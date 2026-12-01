/* evelyn_roy3.c - Sovereign Bare-Metal ROY3 + TLRA + KV31 Engine. */
#include "evelyn_roy3.h"
#include "evelyn_roy3_ext.h"
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#if defined(_WIN32)
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>
#else
#include <fcntl.h>
#include <pthread.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <sys/time.h>
#include <unistd.h>
#endif

/* ======================================================================
   1. HIGH-RES CLOCK, LITTLE-ENDIAN READERS & CRC32
   ====================================================================== */
static double evl_now_ms(void) {
#if defined(_WIN32)
  LARGE_INTEGER freq, cnt;
  QueryPerformanceFrequency(&freq);
  QueryPerformanceCounter(&cnt);
  return (double)cnt.QuadPart * 1000.0 / (double)freq.QuadPart;
#else
  struct timeval tv;
  gettimeofday(&tv, NULL);
  return (double)tv.tv_sec * 1000.0 + (double)tv.tv_usec / 1000.0;
#endif
}

static unsigned short rd_u16(const unsigned char *p) {
  return (unsigned short)((unsigned int)p[0] | ((unsigned int)p[1] << 8));
}
static unsigned int rd_u32(const unsigned char *p) {
  return (unsigned int)p[0] | ((unsigned int)p[1] << 8) | ((unsigned int)p[2] << 16) | ((unsigned int)p[3] << 24);
}
static float rd_f32(const unsigned char *p) {
  unsigned int u = rd_u32(p);
  float f;
  memcpy(&f, &u, 4);
  return f;
}
static void wr_u16(unsigned char *p, unsigned short v) {
  p[0] = (unsigned char)(v & 0xFFU); p[1] = (unsigned char)((v >> 8) & 0xFFU);
}
static void wr_u32(unsigned char *p, unsigned int v) {
  p[0] = (unsigned char)(v & 0xFFU); p[1] = (unsigned char)((v >> 8) & 0xFFU);
  p[2] = (unsigned char)((v >> 16) & 0xFFU); p[3] = (unsigned char)((v >> 24) & 0xFFU);
}
static void wr_f32(unsigned char *p, float f) {
  unsigned int u;
  memcpy(&u, &f, 4);
  wr_u32(p, u);
}

unsigned int evl_crc32_bytes(const unsigned char *buf, size_t len) {
  unsigned int crc = 0xFFFFFFFFU;
  size_t i;
  int bit;
  for (i = 0; i < len; i++) {
    crc ^= (unsigned int)buf[i];
    for (bit = 0; bit < 8; bit++) {
      unsigned int mask = (crc & 1U) ? 0xEDB88320U : 0U;
      crc = (crc >> 1) ^ mask;
    }
  }
  return crc ^ 0xFFFFFFFFU;
}

/* ======================================================================
   2. ROY3 HEADER PARSER (100% PARITY WITH parseRoy3Header)
   ====================================================================== */
static size_t table_file_bytes(int rows, int cols) {
  return (size_t)rows * (size_t)(4 + cols);
}

static size_t layer_file_bytes(const EvlRoy3Header *h, int l) {
  int kd = h->kv_dim;
  size_t attn = (size_t)(4 * h->D) + table_file_bytes(h->D, h->D) +
                table_file_bytes(kd, h->D) + table_file_bytes(kd, h->D) +
                table_file_bytes(h->D, h->D) + (size_t)(4 * h->D);
  if (h->has_moe && l >= h->moe_first) {
    return attn + table_file_bytes(h->moe_experts, h->D) + (size_t)(4 * h->moe_experts) +
           (size_t)h->moe_experts * (table_file_bytes(h->moe_exp_hid, h->D) + table_file_bytes(h->D, h->moe_exp_hid));
  }
  return attn + table_file_bytes(h->HID, h->D) + table_file_bytes(h->D, h->HID);
}

int evl_parse_roy3_header(const unsigned char *buf, size_t len, EvlRoy3Header *out, char *err, size_t err_cap) {
  unsigned int VOCAB, CTX, FLAGS, NHEADS, known;
  int D, L, H, HID, l;
  size_t ext, sz;

  memset(out, 0, sizeof(*out));
  if (!buf || len < EVL_ROY3_HEADER_BYTES) {
    if (err) snprintf(err, err_cap, "ROY3 buffer too short");
    return -1;
  }
  if (buf[0] != 'R' || buf[1] != 'O' || buf[2] != 'Y' || buf[3] != '3') {
    if (err) snprintf(err, err_cap, "Not a ROY3 file");
    return -1;
  }

  VOCAB  = rd_u32(buf + 4);
  CTX    = rd_u32(buf + 8);
  D      = (int)rd_u16(buf + 12);
  L      = (int)rd_u16(buf + 14);
  H      = (int)rd_u16(buf + 16);
  HID    = (int)rd_u16(buf + 18);
  FLAGS  = (unsigned int)rd_u16(buf + 20);
  NHEADS = (unsigned int)rd_u16(buf + 22);

  if (VOCAB < 2U || CTX < 16U || D < 8 || L < 1 || H < 1 || HID < 1 || (D % H) != 0) {
    if (err) snprintf(err, err_cap, "Invalid ROY3 dimensions");
    return -1;
  }
  if (VOCAB > 1048576U || CTX > 1048576U || D > 4096 || L > 128 || HID > 65535 || NHEADS > 4096U) {
    if (err) snprintf(err, err_cap, "ROY3 header asks for more than the limits allow");
    return -1;
  }

  known = (unsigned int)(EVL_FLAG_ROPE | EVL_FLAG_HEADS | EVL_FLAG_LOOP | EVL_FLAG_MOE |
                         EVL_FLAG_LOOPX | EVL_FLAG_GQA | EVL_FLAG_RELU2 | EVL_FLAG_ENGRAM | EVL_FLAG_ROPEBASE);
  if (FLAGS & EVL_FLAG_LOOP) known |= 0x1F00U;
  if (FLAGS & ~known) {
    if (err) snprintf(err, err_cap, "ROY3 header has flag bits that are not defined");
    return -1;
  }
  if (!(FLAGS & EVL_FLAG_HEADS) && NHEADS != 0U) {
    if (err) snprintf(err, err_cap, "ROY3 header has assistant outputs but not the heads flag");
    return -1;
  }
  if ((FLAGS & EVL_FLAG_HEADS) && NHEADS == 0U) {
    if (err) snprintf(err, err_cap, "ROY3 header has the heads flag but no outputs");
    return -1;
  }

  out->VOCAB = VOCAB; out->CTX = CTX;
  out->D = D; out->L = L; out->H = H; out->HD = D / H; out->HID = HID;
  out->use_rope = (FLAGS & EVL_FLAG_ROPE) != 0;
  out->has_heads = (FLAGS & EVL_FLAG_HEADS) != 0;
  out->n_heads = (int)NHEADS;
  out->train_loops = 1;
  if (FLAGS & EVL_FLAG_LOOP) {
    out->train_loops = (int)((FLAGS >> 8) & 0x1FU);
    if (out->train_loops < 1 || out->train_loops > 16) {
      if (err) snprintf(err, err_cap, "ROY3 loop flag needs trainLoops 1..16");
      return -1;
    }
  }
  if (out->use_rope && (out->HD % 2) != 0) {
    if (err) snprintf(err, err_cap, "ROY3 with rotary positions needs an even head width");
    return -1;
  }

  ext = EVL_ROY3_HEADER_BYTES;
  if (FLAGS & EVL_FLAG_MOE) {
    if (len < ext + 8) { if (err) snprintf(err, err_cap, "ROY3 buffer too short for MoE"); return -1; }
    out->has_moe = 1;
    out->moe_experts = (int)rd_u16(buf + ext);
    out->moe_topk    = (int)rd_u16(buf + ext + 2);
    out->moe_exp_hid = (int)rd_u16(buf + ext + 4);
    out->moe_first   = (int)rd_u16(buf + ext + 6);
    ext += 8;
    if (out->moe_experts < 2 || out->moe_experts > 64 || out->moe_topk < 1 ||
        out->moe_topk > out->moe_experts || out->moe_exp_hid < 1 || out->moe_exp_hid > 65535 || out->moe_first >= L) {
      if (err) snprintf(err, err_cap, "ROY3 MoE extension is invalid");
      return -1;
    }
  }
  if (FLAGS & EVL_FLAG_LOOPX) {
    unsigned int gbyte;
    if (!(FLAGS & EVL_FLAG_LOOP) || len < ext + 4) {
      if (err) snprintf(err, err_cap, "ROY3 invalid loopx");
      return -1;
    }
    out->has_loopx = 1;
    out->loopx_from = (int)buf[ext];
    out->loopx_to   = (int)buf[ext + 1];
    out->loopx_scale_mode = (int)buf[ext + 2];
    gbyte = (unsigned int)buf[ext + 3];
    out->loopx_gamma = (gbyte >= 16U && gbyte <= 248U) ? ((float)gbyte / 256.0f) : 0.75f;
    ext += 4;
    /* FIXED LANDMINE #1: Allow scale_mode == 2 (Banach fixed-point contraction)! */
    if (out->loopx_scale_mode > 2 || out->loopx_to > L ||
        (out->loopx_to > 0 && out->loopx_from >= out->loopx_to) ||
        (out->loopx_to == 0 && out->loopx_from != 0)) {
      if (err) snprintf(err, err_cap, "ROY3 loopx bounds invalid");
      return -1;
    }
  }
  out->kv_heads = H;
  out->kv_dim = D;
  if (FLAGS & EVL_FLAG_GQA) {
    if (len < ext + 4) { if (err) snprintf(err, err_cap, "ROY3 short GQA"); return -1; }
    out->has_gqa = 1;
    out->kv_heads = (int)rd_u16(buf + ext);
    ext += 4;
    if (out->kv_heads < 1 || (H % out->kv_heads) != 0) {
      if (err) snprintf(err, err_cap, "ROY3 GQA kvHeads must divide H");
      return -1;
    }
    out->kv_dim = out->HD * out->kv_heads;
  }
  if (FLAGS & EVL_FLAG_RELU2) {
    if (len < ext + 2) { if (err) snprintf(err, err_cap, "ROY3 short ReLU2"); return -1; }
    out->has_relu2 = 1;
    out->relu2_mode = (int)rd_u16(buf + ext);
    ext += 2;
  }
  if (FLAGS & EVL_FLAG_ENGRAM) {
    if (len < ext + 8) { if (err) snprintf(err, err_cap, "ROY3 short Engram"); return -1; }
    out->has_engram = 1;
    out->eg_ngram = (int)rd_u16(buf + ext);
    out->eg_slots = (int)rd_u16(buf + ext + 2);
    out->eg_dim   = (int)rd_u16(buf + ext + 4);
    if (out->eg_slots <= 0) out->eg_slots = 256;
    if (out->eg_dim <= 0) out->eg_dim = D;
    ext += 8;
  }
  if (FLAGS & EVL_FLAG_ROPEBASE) {
    if (len < ext + 4) { if (err) snprintf(err, err_cap, "ROY3 short RoPE base"); return -1; }
    out->has_rope_base = 1;
    out->rope_base = rd_f32(buf + ext);
    ext += 4;
  }
  out->header_bytes = ext;

  sz = ext + table_file_bytes((int)VOCAB, D);
  if (!out->use_rope) sz += table_file_bytes((int)CTX, D);
  for (l = 0; l < L; l++) sz += layer_file_bytes(out, l);
  sz += (size_t)(4 * D);
  if (out->has_heads && out->n_heads > 0) {
    sz += table_file_bytes(out->n_heads, D) + (size_t)(4 * out->n_heads);
  }
  if (out->has_engram) {
    sz += (size_t)out->eg_slots * (size_t)(4 + out->eg_dim);
  }
  out->expected_file_bytes = sz;
  return 0;
}

/* ======================================================================
   3. ZERO-DEPENDENCY SUBWORD VOCAB PARSER (CodeSubwordTokenizer PARITY)
   ====================================================================== */
void evl_subword_free(EvlSubwordVocab *v) {
  int i;
  if (!v) return;
  if (v->tokens) {
    for (i = 0; i < v->count; i++) free(v->tokens[i]);
    free(v->tokens);
  }
  free(v->lengths);
  memset(v, 0, sizeof(*v));
}

static char *dup_bytes(const char *s, int len) {
  char *p = (char *)malloc((size_t)len + 1);
  if (!p) return NULL;
  if (len > 0) memcpy(p, s, (size_t)len);
  p[len] = '\0';
  return p;
}

int evl_subword_load_json(EvlSubwordVocab *v, const char *json_text, char *err, size_t err_cap) {
  const char *p, *arr;
  int cap = 1024, i;
  evl_subword_free(v);
  if (!json_text) { if (err) snprintf(err, err_cap, "empty vocab json"); return -1; }

  arr = strstr(json_text, "\"extra\"");
  if (!arr) arr = json_text;
  p = strchr(arr, '[');
  if (!p) { if (err) snprintf(err, err_cap, "vocab json missing '['"); return -1; }
  p++;

  v->tokens  = (char **)calloc((size_t)cap, sizeof(char *));
  v->lengths = (int *)calloc((size_t)cap, sizeof(int));
  if (!v->tokens || !v->lengths) return -1;

  v->tokens[0] = dup_bytes("", 0); v->lengths[0] = 0;
  v->tokens[1] = dup_bytes("", 0); v->lengths[1] = 0;
  for (i = 2; i < 256; i++) {
    char ch = (char)i;
    v->tokens[i] = dup_bytes(&ch, 1);
    v->lengths[i] = 1;
  }
  v->count = 256;

  while (*p) {
    while (*p && (*p == ' ' || *p == '\t' || *p == '\r' || *p == '\n' || *p == ',')) p++;
    if (*p == ']' || *p == '\0') break;
    if (*p != '"') { if (err) snprintf(err, err_cap, "unexpected char in vocab json"); evl_subword_free(v); return -1; }
    p++;
    {
      char tmp[512];
      int tlen = 0, dup = 0, k;
      while (*p && *p != '"') {
        unsigned char c = (unsigned char)*p++;
        if (c == '\\' && *p) {
          char esc = *p++;
          if (esc == 'n') c = '\n';
          else if (esc == 'r') c = '\r';
          else if (esc == 't') c = '\t';
          else if (esc == '"' || esc == '\\' || esc == '/') c = (unsigned char)esc;
          else if (esc == 'u' && p[0] && p[1] && p[2] && p[3]) {
            unsigned int u = 0;
            int h;
            for (h = 0; h < 4; h++) {
              char d = p[h];
              u <<= 4;
              if (d >= '0' && d <= '9') u |= (unsigned int)(d - '0');
              else if (d >= 'a' && d <= 'f') u |= (unsigned int)(d - 'a' + 10);
              else if (d >= 'A' && d <= 'F') u |= (unsigned int)(d - 'A' + 10);
            }
            p += 4;
            if (u < 0x80U) {
              c = (unsigned char)u;
            } else if (u < 0x800U) {
              if (tlen + 2 < (int)sizeof(tmp)) {
                tmp[tlen++] = (char)(0xC0U | (u >> 6));
                tmp[tlen++] = (char)(0x80U | (u & 0x3FU));
              }
              continue;
            } else {
              if (tlen + 3 < (int)sizeof(tmp)) {
                tmp[tlen++] = (char)(0xE0U | (u >> 12));
                tmp[tlen++] = (char)(0x80U | ((u >> 6) & 0x3FU));
                tmp[tlen++] = (char)(0x80U | (u & 0x3FU));
              }
              continue;
            }
          }
        }
        if (tlen + 1 < (int)sizeof(tmp)) tmp[tlen++] = (char)c;
      }
      if (*p == '"') p++;
      if (tlen >= 2) {
        for (k = 256; k < v->count; k++) {
          if (v->lengths[k] == tlen && memcmp(v->tokens[k], tmp, (size_t)tlen) == 0) { dup = 1; break; }
        }
        if (!dup) {
          if (v->count >= cap) {
            cap *= 2;
            v->tokens  = (char **)realloc(v->tokens, (size_t)cap * sizeof(char *));
            v->lengths = (int *)realloc(v->lengths, (size_t)cap * sizeof(int));
          }
          v->tokens[v->count]  = dup_bytes(tmp, tlen);
          v->lengths[v->count] = tlen;
          v->count++;
        }
      }
    }
  }
  v->loaded = 1;
  return v->count;
}

int evl_subword_load_file(EvlSubwordVocab *v, const char *path, char *err, size_t err_cap) {
  FILE *fp = fopen(path, "rb");
  long sz;
  char *buf;
  int rc;
  if (!fp) { if (err) snprintf(err, err_cap, "cannot open vocab %s", path); return -1; }
  fseek(fp, 0, SEEK_END);
  sz = ftell(fp);
  fseek(fp, 0, SEEK_SET);
  if (sz <= 0 || sz > 16 * 1024 * 1024) { fclose(fp); return -1; }
  buf = (char *)malloc((size_t)sz + 1);
  if (!buf) { fclose(fp); return -1; }
  if (fread(buf, 1, (size_t)sz, fp) != (size_t)sz) { free(buf); fclose(fp); return -1; }
  buf[sz] = '\0';
  fclose(fp);
  rc = evl_subword_load_json(v, buf, err, err_cap);
  free(buf);
  return rc;
}

int evl_roy3_encode(const EvlRoy3Engine *e, const char *text, int *out_ids, int max_ids) {
  const unsigned char *s = (const unsigned char *)(text ? text : "");
  size_t n = strlen((const char *)s), i = 0;
  int count = 0;
  if (e->vocab.loaded) {
    while (i < n && count < max_ids) {
      unsigned char c0 = s[i];
      int best_id = -1, best_len = 0, k;
      for (k = 256; k < e->vocab.count && k < (int)e->h.VOCAB; k++) {
        int len = e->vocab.lengths[k];
        if (len > best_len && (unsigned char)e->vocab.tokens[k][0] == c0 && i + (size_t)len <= n) {
          if (memcmp(s + i, e->vocab.tokens[k], (size_t)len) == 0) {
            best_id = k;
            best_len = len;
          }
        }
      }
      if (best_id >= 0) {
        out_ids[count++] = best_id;
        i += (size_t)best_len;
      } else {
        int tok = (c0 <= 1U) ? 32 : (int)c0;
        if (tok < (int)e->h.VOCAB) out_ids[count++] = tok;
        i++;
      }
    }
    return count;
  }

  if (e->h.VOCAB == 97U) {
    for (i = 0; i < n && count < max_ids; i++) {
      unsigned char c = s[i];
      if (c == 10U || c == 9U) out_ids[count++] = 2;
      else if (c >= 32U && c <= 126U) out_ids[count++] = (int)(c - 30U);
    }
    return count;
  }
  for (i = 0; i < n && count < max_ids; i++) {
    int c = (int)s[i];
    if (c <= 1) c = 32;
    if (c < (int)e->h.VOCAB) out_ids[count++] = c;
  }
  return count;
}

void evl_roy3_decode(const EvlRoy3Engine *e, const int *ids, int n_ids, char *out_text, size_t out_cap) {
  size_t pos = 0;
  int i;
  if (out_cap == 0) return;
  for (i = 0; i < n_ids; i++) {
    int t = ids[i];
    if (t <= 1) continue;
    if (e->vocab.loaded && t < e->vocab.count) {
      int len = e->vocab.lengths[t];
      if (pos + (size_t)len + 1 >= out_cap) break;
      memcpy(out_text + pos, e->vocab.tokens[t], (size_t)len);
      pos += (size_t)len;
    } else {
      char ch = (char)((e->h.VOCAB == 97U) ? (t + 30) : t);
      if (pos + 2 >= out_cap) break;
      out_text[pos++] = ch;
    }
  }
  out_text[pos] = '\0';
}

/* ======================================================================
   4. PERSISTENT MULTI-CORE WORKER POOL (USER-SPACE SPIN-BARRIER + 0% IDLE SLEEP)
   ======================================================================
   During active generation, workers spin in user space with PAUSE (YieldProcessor)
   for ~40 ns CCX-local wakeup (zero Win32 kernel syscalls!). After ~25 ms of idle
   silence between prompts, workers automatically park on an OS event (0% idle CPU). */
#if defined(_WIN32)
#define EVL_CPU_PAUSE() YieldProcessor()
#elif defined(__x86_64__) || defined(__i386__)
#define EVL_CPU_PAUSE() __asm__ __volatile__("pause" ::: "memory")
#else
#define EVL_CPU_PAUSE() ((void)0)
#endif

typedef struct EvlWorkerPool {
  int n_workers; /* max spawned helper threads = total_threads - 1 */
  volatile long stop;
  volatile long gen;
  volatile long active_helpers;
  volatile long done_count;
  volatile long sleeping;
  EvlRawKernelFn active_fn;
  EvlMatvecTask tasks[EVL_MAX_THREADS];
  const EvlSiliconInfo *silicon;
#if defined(_WIN32)
  HANDLE wake_ev[EVL_MAX_THREADS];
  HANDLE threads[EVL_MAX_THREADS];
#else
  pthread_mutex_t mtx;
  pthread_cond_t cv_start;
  pthread_t threads[EVL_MAX_THREADS];
#endif
} EvlWorkerPool;

typedef struct {
  EvlWorkerPool *pool;
  int slot; /* 1 .. n_workers */
} EvlWorkerArg;

#if defined(_WIN32)
static DWORD WINAPI win32_worker_proc(LPVOID param) {
  EvlWorkerArg *arg = (EvlWorkerArg *)param;
  EvlWorkerPool *p = arg->pool;
  int slot = arg->slot;
  long my_gen = 0;
  free(arg);
  evl_pin_current_thread(p->silicon, slot);
  for (;;) {
    int spins = 0;
    while (!p->stop && p->gen == my_gen) {
      if (spins < 400000) {
        spins++;
        EVL_CPU_PAUSE();
      } else {
        InterlockedIncrement(&p->sleeping);
        if (!p->stop && p->gen == my_gen) {
          WaitForSingleObject(p->wake_ev[slot], 50);
        }
        InterlockedDecrement(&p->sleeping);
        spins = 0;
      }
    }
    if (p->stop) break;
    my_gen = p->gen;
    if (slot <= p->active_helpers) {
      p->active_fn(&p->tasks[slot]);
      InterlockedIncrement(&p->done_count);
    }
  }
  return 0;
}
#else
static void *posix_worker_proc(void *param) {
  EvlWorkerArg *arg = (EvlWorkerArg *)param;
  EvlWorkerPool *p = arg->pool;
  int slot = arg->slot;
  long my_gen = 0;
  free(arg);
  evl_pin_current_thread(p->silicon, slot);
  for (;;) {
    int spins = 0;
    while (!p->stop && p->gen == my_gen) {
      if (spins < 400000) {
        spins++;
        EVL_CPU_PAUSE();
      } else {
        pthread_mutex_lock(&p->mtx);
        p->sleeping++;
        if (!p->stop && p->gen == my_gen) pthread_cond_wait(&p->cv_start, &p->mtx);
        p->sleeping--;
        pthread_mutex_unlock(&p->mtx);
        spins = 0;
      }
    }
    if (p->stop) break;
    my_gen = p->gen;
    if (slot <= p->active_helpers) {
      p->active_fn(&p->tasks[slot]);
      __sync_fetch_and_add(&p->done_count, 1);
    }
  }
  return NULL;
}
#endif

static EvlWorkerPool *pool_create(int total_threads, const EvlSiliconInfo *silicon) {
  EvlWorkerPool *p;
  int i;
  if (total_threads <= 1) return NULL;
  if (total_threads > EVL_MAX_THREADS) total_threads = EVL_MAX_THREADS;
  p = (EvlWorkerPool *)calloc(1, sizeof(EvlWorkerPool));
  if (!p) return NULL;
  p->n_workers = total_threads - 1;
  p->silicon = silicon;
  evl_pin_current_thread(silicon, 0);

#if defined(_WIN32)
  for (i = 1; i <= p->n_workers; i++) {
    EvlWorkerArg *arg = (EvlWorkerArg *)malloc(sizeof(EvlWorkerArg));
    p->wake_ev[i] = CreateEventA(NULL, FALSE, FALSE, NULL);
    arg->pool = p; arg->slot = i;
    p->threads[i] = CreateThread(NULL, 0, win32_worker_proc, arg, 0, NULL);
  }
#else
  pthread_mutex_init(&p->mtx, NULL);
  pthread_cond_init(&p->cv_start, NULL);
  for (i = 1; i <= p->n_workers; i++) {
    EvlWorkerArg *arg = (EvlWorkerArg *)malloc(sizeof(EvlWorkerArg));
    arg->pool = p; arg->slot = i;
    pthread_create(&p->threads[i], NULL, posix_worker_proc, arg);
  }
#endif
  return p;
}

static void pool_destroy(EvlWorkerPool *p) {
  int i;
  if (!p) return;
  p->stop = 1;
#if defined(_WIN32)
  MemoryBarrier();
  for (i = 1; i <= p->n_workers; i++) SetEvent(p->wake_ev[i]);
  for (i = 1; i <= p->n_workers; i++) {
    WaitForSingleObject(p->threads[i], INFINITE);
    CloseHandle(p->threads[i]);
    CloseHandle(p->wake_ev[i]);
  }
#else
  pthread_mutex_lock(&p->mtx);
  p->gen++;
  pthread_cond_broadcast(&p->cv_start);
  pthread_mutex_unlock(&p->mtx);
  for (i = 1; i <= p->n_workers; i++) pthread_join(p->threads[i], NULL);
  pthread_mutex_destroy(&p->mtx);
  pthread_cond_destroy(&p->cv_start);
#endif
  free(p);
}

/* ======================================================================
   5. ALIGNED WEIGHT SLAB LOADER & KERNEL DISPATCH
   ====================================================================== */
static signed char *alloc_aligned64(size_t bytes, void **raw_out) {
  void *raw = malloc(bytes + 64);
  size_t addr;
  if (!raw) { *raw_out = NULL; return NULL; }
  *raw_out = raw;
  addr = ((size_t)raw + 63U) & ~(size_t)63U;
  memset((void *)addr, 0, bytes);
  return (signed char *)addr;
}

static void free_table(EvlRoy3Table *t) {
  if (!t) return;
  if (t->lora) {
    free(t->lora->A);
    free(t->lora->B);
    free(t->lora);
  }
  free(t->w_raw_alloc);
  free(t->scale);
  memset(t, 0, sizeof(*t));
}

static int read_table(const unsigned char *buf, size_t *off, int rows, int cols, int is_pinned, EvlRoy3Table *t) {
  int r;
  size_t stride = ((size_t)cols + 63U) & ~(size_t)63U;
  memset(t, 0, sizeof(*t));
  t->rows = rows;
  t->cols = cols;
  t->stride = stride;
  t->is_pinned = is_pinned;
  t->scale = (float *)malloc((size_t)rows * sizeof(float));
  t->w_pad = alloc_aligned64((size_t)rows * stride, &t->w_raw_alloc);
  if (!t->scale || !t->w_pad) return -1;
  for (r = 0; r < rows; r++) {
    t->scale[r] = rd_f32(buf + *off);
    *off += 4;
    memcpy(t->w_pad + (size_t)r * stride, buf + *off, (size_t)cols);
    *off += (size_t)cols;
  }
  return 0;
}

static float *read_gains(const unsigned char *buf, size_t *off, int n) {
  float *g = (float *)malloc((size_t)n * sizeof(float));
  int i;
  if (!g) return NULL;
  for (i = 0; i < n; i++) {
    g[i] = rd_f32(buf + *off);
    *off += 4;
  }
  return g;
}

static void lora_add(EvlRoy3Engine *e, const EvlLoraBranch *lr, const float *x, float *y) {
  int k, c, r, rank = lr->rank, cols = lr->cols, rows = lr->rows;
  for (k = 0; k < rank; k++) {
    float s = 0.0f;
    const float *ar = lr->A + k * cols;
    for (c = 0; c < cols; c++) s += ar[c] * x[c];
    e->lora_ax[k] = s;
  }
  for (r = 0; r < rows; r++) {
    float s = 0.0f;
    const float *br = lr->B + r * rank;
    for (k = 0; k < rank; k++) s += br[k] * e->lora_ax[k];
    y[r] += lr->scale * s;
  }
}

static void run_matvec(EvlRoy3Engine *e, const EvlRoy3Table *t, const float *x, float *y) {
  EvlRawKernelFn fn = t->is_pinned ? e->kernels.fn_hot : e->kernels.fn_cold;
  size_t stride = t->stride;
  size_t n_blocks = stride / EVL_Q15_BLOCK;

  if (e->kernels.exact_f32) {
    memcpy(e->x_pad_f32, x, (size_t)t->cols * sizeof(float));
    if (stride > (size_t)t->cols) {
      memset(e->x_pad_f32 + t->cols, 0, (stride - (size_t)t->cols) * sizeof(float));
    }
  } else {
    evl_quantize_x_q15(x, (size_t)t->cols, stride, e->x_q15, e->x_bscales);
  }

  /* Adaptive work-per-core gate: require >= 48 KB of weight work per thread so tiny L1/L2-hot
     matrices run zero-overhead single-core while larger matrices fan out across CCX spin-workers! */
  {
    size_t work_bytes = (size_t)t->rows * stride;
    int max_useful = (int)(work_bytes / 49152U);
    int use_threads = e->num_threads;
    if (max_useful < use_threads) use_threads = max_useful;
    if (e->pool && use_threads >= 2 && t->rows >= 64) {
      EvlWorkerPool *p = e->pool;
      int helpers = use_threads - 1;
      int chunk, w;
      if (helpers > p->n_workers) helpers = p->n_workers;
      use_threads = helpers + 1;
      chunk = ((t->rows + use_threads - 1) / use_threads + 3) & ~3;

      for (w = 0; w < use_threads; w++) {
        int rs = w * chunk;
        int re = rs + chunk;
        if (rs >= t->rows) rs = re = t->rows;
        if (re > t->rows) re = t->rows;
        p->tasks[w].w_rows     = t->w_pad;
        p->tasks[w].row_scales = t->scale;
        p->tasks[w].x_q15      = e->x_q15;
        p->tasks[w].x_bscales  = e->x_bscales;
        p->tasks[w].x_f32      = e->x_pad_f32;
        p->tasks[w].y_out      = y;
        p->tasks[w].stride     = stride;
        p->tasks[w].num_blocks = n_blocks;
        p->tasks[w].row_start  = (size_t)rs;
        p->tasks[w].row_end    = (size_t)re;
      }
      p->active_fn = fn;
      p->active_helpers = helpers;
      p->done_count = 0;
#if defined(_WIN32)
      InterlockedIncrement(&p->gen);
      if (p->sleeping > 0) {
        for (w = 1; w <= helpers; w++) SetEvent(p->wake_ev[w]);
      }
      fn(&p->tasks[0]);
      while (p->done_count < helpers) EVL_CPU_PAUSE();
#else
      __sync_fetch_and_add(&p->gen, 1);
      if (p->sleeping > 0) {
        pthread_mutex_lock(&p->mtx);
        pthread_cond_broadcast(&p->cv_start);
        pthread_mutex_unlock(&p->mtx);
      }
      fn(&p->tasks[0]);
      while (p->done_count < helpers) EVL_CPU_PAUSE();
#endif
    } else {
      EvlMatvecTask task;
      task.w_rows     = t->w_pad;
      task.row_scales = t->scale;
      task.x_q15      = e->x_q15;
      task.x_bscales  = e->x_bscales;
      task.x_f32      = e->x_pad_f32;
      task.y_out      = y;
      task.stride     = stride;
      task.num_blocks = n_blocks;
      task.row_start  = 0;
      task.row_end    = (size_t)t->rows;
      fn(&task);
    }
  }

  if (t->lora) lora_add(e, t->lora, x, y);
}

static void run_matvec_sparse(EvlRoy3Engine *e, const EvlRoy3Table *t, const float *x, float *y) {
  /* In --exact-f32 mode, skip zero columns when >= 50% zeros (matching js/evelyn_roy3.js _matvecSparse).
     In raw SIMD Q15 mode, 256-bit/512-bit dense SIMD is faster unless > 85% sparse! */
  int cols = t->cols, rows = t->rows, c, r, k = 0;
  int threshold = e->kernels.exact_f32 ? (cols >> 1) : (cols / 8);
  for (c = 0; c < cols; c++) {
    if (x[c] != 0.0f) {
      e->nz_idx[k] = c;
      e->nz_val[k] = x[c];
      k++;
    }
  }
  if (k > threshold) {
    run_matvec(e, t, x, y);
    return;
  }
  for (r = 0; r < rows; r++) {
    float s = 0.0f;
    const signed char *wr = t->w_pad + (size_t)r * t->stride;
    for (c = 0; c < k; c++) s += (float)wr[e->nz_idx[c]] * e->nz_val[c];
    y[r] = s * t->scale[r];
  }
  if (t->lora) lora_add(e, t->lora, x, y);
}

/* ======================================================================
   6. ENGINE LIFECYCLE, LOADING & SILICON CONFIGURATION
   ====================================================================== */
void evl_roy3_init(EvlRoy3Engine *e) {
  memset(e, 0, sizeof(*e));
  evl_probe_silicon(&e->silicon);
  e->num_threads = e->silicon.recommended_threads;
  evl_jit_init(&e->kernels, &e->silicon, e->silicon.best_tier, 0);
}

int evl_roy3_configure_silicon(EvlRoy3Engine *e, EvlKernelTier tier_override, int use_tier_override, int exact_f32, int threads) {
  EvlKernelTier want = use_tier_override ? tier_override : e->silicon.best_tier;
  if (e->pool) { pool_destroy(e->pool); e->pool = NULL; }
  evl_jit_free(&e->kernels);
  if (threads > 0) e->num_threads = threads;
  else e->num_threads = e->silicon.recommended_threads;
  if (e->num_threads < 1) e->num_threads = 1;
  if (e->num_threads > EVL_MAX_THREADS) e->num_threads = EVL_MAX_THREADS;
  if (e->num_threads > 1) e->pool = pool_create(e->num_threads, &e->silicon);
  return evl_jit_init(&e->kernels, &e->silicon, want, exact_f32);
}

static void free_model_buffers(EvlRoy3Engine *e) {
  int l, vl, ex;
  if (!e->loaded) return;
  free_table(&e->emb);
  if (e->has_pos) free_table(&e->pos);
  for (l = 0; l < e->h.L; l++) {
    if (e->g1) free(e->g1[l]);
    if (e->g2) free(e->g2[l]);
    if (e->orig_g1) free(e->orig_g1[l]);
    if (e->orig_g2) free(e->orig_g2[l]);
    if (e->wq) free_table(&e->wq[l]);
    if (e->wk) free_table(&e->wk[l]);
    if (e->wv) free_table(&e->wv[l]);
    if (e->wo) free_table(&e->wo[l]);
    if (e->f1) free_table(&e->f1[l]);
    if (e->f2) free_table(&e->f2[l]);
    if (e->moe_layers && e->h.has_moe && l >= e->h.moe_first) {
      free_table(&e->moe_layers[l].router);
      free(e->moe_layers[l].bias);
      for (ex = 0; ex < e->h.moe_experts; ex++) {
        free_table(&e->moe_layers[l].f1[ex]);
        free_table(&e->moe_layers[l].f2[ex]);
      }
      free(e->moe_layers[l].f1);
      free(e->moe_layers[l].f2);
    }
  }
  free(e->g1); free(e->g2);
  free(e->orig_g1); free(e->orig_g2);
  free(e->wq); free(e->wk); free(e->wv); free(e->wo);
  free(e->f1); free(e->f2); free(e->moe_layers);
  free(e->gf);
  free(e->orig_gf);
  if (e->h.has_heads) {
    free_table(&e->head_w);
    free(e->head_b);
    free(e->head_out);
  }
  free(e->eg_vecs);
  free(e->loop_scales);
  for (vl = 0; vl < e->total_kv_banks; vl++) {
    free(e->kc[vl]); free(e->vc[vl]);
    free(e->ks[vl]); free(e->vs[vl]);
  }
  free(e->kc); free(e->vc); free(e->ks); free(e->vs);
  free(e->rope_cos); free(e->rope_sin);
  free(e->bx); free(e->bh); free(e->bq); free(e->bt); free(e->ba); free(e->bm); free(e->bs); free(e->score);
  free(e->x_pad_f32); free(e->x_q15); free(e->x_bscales); free(e->lora_ax);
  free(e->b_route); free(e->bm_e); free(e->bt_e);
  free(e->nz_idx); free(e->nz_val);
  e->loaded = 0;
}

void evl_roy3_free(EvlRoy3Engine *e) {
  if (!e) return;
  free_model_buffers(e);
  evl_subword_free(&e->vocab);
  if (e->pool) { pool_destroy(e->pool); e->pool = NULL; }
  evl_jit_free(&e->kernels);
}

int evl_roy3_load_buffer(EvlRoy3Engine *e, const unsigned char *buf, size_t len, char *err, size_t err_cap) {
  EvlRoy3Header h;
  size_t off, max_cols, max_stride, budget_used = 0;
  int l, vl, p, i;

  if (evl_parse_roy3_header(buf, len, &h, err, err_cap) != 0) return -1;
  if (len < h.expected_file_bytes) {
    if (err) snprintf(err, err_cap, "ROY3 file truncated: expected %lu bytes, got %lu",
                      (unsigned long)h.expected_file_bytes, (unsigned long)len);
    return -1;
  }

  free_model_buffers(e);
  e->h = h;
  off = h.header_bytes;

  /* Embedding table is used every token (embed + LM head) -> pin first! */
  read_table(buf, &off, (int)h.VOCAB, h.D, 1, &e->emb);
  budget_used += (size_t)e->emb.rows * e->emb.stride;
  if (!h.use_rope) {
    e->has_pos = 1;
    read_table(buf, &off, (int)h.CTX, h.D, 1, &e->pos);
    budget_used += (size_t)e->pos.rows * e->pos.stride;
  }

  e->g1 = (float **)calloc((size_t)h.L, sizeof(float *));
  e->g2 = (float **)calloc((size_t)h.L, sizeof(float *));
  e->orig_g1 = (float **)calloc((size_t)h.L, sizeof(float *));
  e->orig_g2 = (float **)calloc((size_t)h.L, sizeof(float *));
  e->wq = (EvlRoy3Table *)calloc((size_t)h.L, sizeof(EvlRoy3Table));
  e->wk = (EvlRoy3Table *)calloc((size_t)h.L, sizeof(EvlRoy3Table));
  e->wv = (EvlRoy3Table *)calloc((size_t)h.L, sizeof(EvlRoy3Table));
  e->wo = (EvlRoy3Table *)calloc((size_t)h.L, sizeof(EvlRoy3Table));
  e->f1 = (EvlRoy3Table *)calloc((size_t)h.L, sizeof(EvlRoy3Table));
  e->f2 = (EvlRoy3Table *)calloc((size_t)h.L, sizeof(EvlRoy3Table));
  e->moe_layers = (EvlRoy3MoeLayer *)calloc((size_t)h.L, sizeof(EvlRoy3MoeLayer));
  e->pinned_layers = 0;
  e->total_weight_bytes = budget_used;
  e->pinned_weight_bytes = budget_used;

  for (l = 0; l < h.L; l++) {
    size_t layer_est = layer_file_bytes(&h, l);
    int pin_this = (budget_used + layer_est <= e->silicon.pin_budget_bytes) ? 1 : 0;
    if (pin_this) {
      e->pinned_layers++;
      budget_used += layer_est;
      e->pinned_weight_bytes += layer_est;
    }
    e->total_weight_bytes += layer_est;

    e->g1[l] = read_gains(buf, &off, h.D);
    read_table(buf, &off, h.D, h.D, pin_this, &e->wq[l]);
    read_table(buf, &off, h.kv_dim, h.D, pin_this, &e->wk[l]);
    read_table(buf, &off, h.kv_dim, h.D, pin_this, &e->wv[l]);
    read_table(buf, &off, h.D, h.D, pin_this, &e->wo[l]);
    e->g2[l] = read_gains(buf, &off, h.D);

    if (h.has_moe && l >= h.moe_first) {
      int ex;
      read_table(buf, &off, h.moe_experts, h.D, pin_this, &e->moe_layers[l].router);
      e->moe_layers[l].bias = read_gains(buf, &off, h.moe_experts);
      e->moe_layers[l].f1 = (EvlRoy3Table *)calloc((size_t)h.moe_experts, sizeof(EvlRoy3Table));
      e->moe_layers[l].f2 = (EvlRoy3Table *)calloc((size_t)h.moe_experts, sizeof(EvlRoy3Table));
      for (ex = 0; ex < h.moe_experts; ex++) {
        read_table(buf, &off, h.moe_exp_hid, h.D, pin_this, &e->moe_layers[l].f1[ex]);
        read_table(buf, &off, h.D, h.moe_exp_hid, pin_this, &e->moe_layers[l].f2[ex]);
      }
    } else {
      read_table(buf, &off, h.HID, h.D, pin_this, &e->f1[l]);
      read_table(buf, &off, h.D, h.HID, pin_this, &e->f2[l]);
    }
  }

  e->gf = read_gains(buf, &off, h.D);
  if (h.has_heads && h.n_heads > 0) {
    read_table(buf, &off, h.n_heads, h.D, 1, &e->head_w);
    e->head_b = read_gains(buf, &off, h.n_heads);
    e->head_out = (float *)calloc((size_t)h.n_heads, sizeof(float));
  }
  if (h.has_engram) {
    int es, ei;
    e->eg_vecs = (float *)calloc((size_t)(h.eg_slots * h.eg_dim), sizeof(float));
    for (es = 0; es < h.eg_slots; es++) {
      float sc = rd_f32(buf + off); off += 4;
      for (ei = 0; ei < h.eg_dim; ei++) {
        e->eg_vecs[es * h.eg_dim + ei] = (float)((signed char)buf[off++]) * sc;
      }
    }
  }
  e->base_crc = evl_crc32_bytes(buf, off);

  for (l = 0; l < h.L; l++) {
    e->orig_g1[l] = (float *)malloc((size_t)h.D * sizeof(float));
    e->orig_g2[l] = (float *)malloc((size_t)h.D * sizeof(float));
    memcpy(e->orig_g1[l], e->g1[l], (size_t)h.D * sizeof(float));
    memcpy(e->orig_g2[l], e->g2[l], (size_t)h.D * sizeof(float));
  }
  e->orig_gf = (float *)malloc((size_t)h.D * sizeof(float));
  memcpy(e->orig_gf, e->gf, (size_t)h.D * sizeof(float));
  e->orig_train_loops = h.train_loops;
  e->orig_has_loopx = h.has_loopx;
  e->orig_loopx_scale_mode = h.loopx_scale_mode;
  e->orig_loopx_gamma = h.loopx_gamma;

  e->inference_loops = h.train_loops;
  e->loop_scales = (float *)malloc(16U * sizeof(float)); /* Pre-size up to 16 passes for runtime overrides */
  for (i = 0; i < 16; i++) {
    if (h.has_loopx && h.loopx_scale_mode == 2) {
      e->loop_scales[i] = (float)pow((double)h.loopx_gamma, (double)i);
    } else if (h.has_loopx && h.loopx_scale_mode == 1) {
      e->loop_scales[i] = (float)(1.0 / sqrt((double)(i + 1)));
    } else {
      e->loop_scales[i] = 1.0f;
    }
  }

  e->total_kv_banks = h.L * h.train_loops;
  e->nominal_ctx = h.CTX;
  if (h.use_rope) {
    unsigned int hw_max = evl_roy3_probe_hw_max_ctx(&h);
    if (hw_max > e->h.CTX) e->h.CTX = hw_max;
  }
  e->kv_cap = (int)(e->nominal_ctx > 256U && e->h.use_rope ? e->nominal_ctx : (e->h.use_rope ? (e->h.CTX < 256U ? e->h.CTX : 256U) : e->nominal_ctx));
  e->kv_high_water = 0;

  e->kc = (signed char **)calloc((size_t)e->total_kv_banks, sizeof(signed char *));
  e->vc = (signed char **)calloc((size_t)e->total_kv_banks, sizeof(signed char *));
  e->ks = (float **)calloc((size_t)e->total_kv_banks, sizeof(float *));
  e->vs = (float **)calloc((size_t)e->total_kv_banks, sizeof(float *));
  for (vl = 0; vl < e->total_kv_banks; vl++) {
    e->kc[vl] = (signed char *)calloc((size_t)e->kv_cap * (size_t)h.kv_dim, 1);
    e->vc[vl] = (signed char *)calloc((size_t)e->kv_cap * (size_t)h.kv_dim, 1);
    e->ks[vl] = (float *)calloc((size_t)e->kv_cap, sizeof(float));
    e->vs[vl] = (float *)calloc((size_t)e->kv_cap, sizeof(float));
  }

  if (h.use_rope) {
    int half = h.HD >> 1;
    double base = (h.has_rope_base && h.rope_base > 0.0f) ? (double)h.rope_base : 10000.0;
    e->rope_cos = (float *)malloc((size_t)e->kv_cap * (size_t)half * sizeof(float));
    e->rope_sin = (float *)malloc((size_t)e->kv_cap * (size_t)half * sizeof(float));
    for (p = 0; p < e->kv_cap; p++) {
      for (i = 0; i < half; i++) {
        double theta = (double)p * pow(base, (-2.0 * (double)i) / (double)h.HD);
        e->rope_cos[p * half + i] = (float)cos(theta);
        e->rope_sin[p * half + i] = (float)sin(theta);
      }
    }
  }

  max_cols = (size_t)h.D;
  if ((size_t)h.HID > max_cols) max_cols = (size_t)h.HID;
  if (h.has_moe && (size_t)h.moe_exp_hid > max_cols) max_cols = (size_t)h.moe_exp_hid;
  max_stride = (max_cols + 63U) & ~(size_t)63U;

  e->bx = (float *)calloc((size_t)h.D, sizeof(float));
  e->bh = (float *)calloc((size_t)h.D, sizeof(float));
  e->bq = (float *)calloc((size_t)h.D, sizeof(float));
  e->bt = (float *)calloc((size_t)h.D, sizeof(float));
  e->ba = (float *)calloc((size_t)h.D, sizeof(float));
  e->bm = (float *)calloc((size_t)h.HID, sizeof(float));
  e->bs = (float *)calloc((size_t)((unsigned int)e->kv_cap > h.VOCAB ? (unsigned int)e->kv_cap : h.VOCAB), sizeof(float));
  e->score = (float *)calloc((size_t)h.VOCAB, sizeof(float));
  e->x_pad_f32 = (float *)calloc(max_stride, sizeof(float));
  e->x_q15 = (short *)calloc(max_stride, sizeof(short));
  e->x_bscales = (float *)calloc(max_stride / EVL_Q15_BLOCK + 2, sizeof(float));
  e->lora_ax = (float *)calloc(256, sizeof(float));
  e->nz_idx = (int *)calloc(max_stride, sizeof(int));
  e->nz_val = (float *)calloc(max_stride, sizeof(float));
  if (h.has_moe) {
    e->b_route = (float *)calloc((size_t)h.moe_experts, sizeof(float));
    e->bm_e = (float *)calloc((size_t)h.moe_exp_hid, sizeof(float));
    e->bt_e = (float *)calloc((size_t)h.D, sizeof(float));
  }

  if (e->num_threads > 1 && !e->pool) {
    e->pool = pool_create(e->num_threads, &e->silicon);
  }
  e->pointer_copy_enabled = 1;
  e->pointer_copy_boost = 32.0f;
  e->loaded = 1;
  return 0;
}

int evl_roy3_load_file(EvlRoy3Engine *e, const char *path, char *err, size_t err_cap) {
#if defined(_WIN32)
  HANDLE hf = CreateFileA(path, GENERIC_READ, FILE_SHARE_READ, NULL, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, NULL);
  LARGE_INTEGER fsz;
  HANDLE hm;
  const unsigned char *view;
  int rc;
  if (hf == INVALID_HANDLE_VALUE) {
    if (err) snprintf(err, err_cap, "cannot open %s", path);
    return -1;
  }
  if (!GetFileSizeEx(hf, &fsz) || fsz.QuadPart <= 0) {
    CloseHandle(hf);
    if (err) snprintf(err, err_cap, "empty file %s", path);
    return -1;
  }
  hm = CreateFileMappingA(hf, NULL, PAGE_READONLY, 0, 0, NULL);
  if (!hm) { CloseHandle(hf); return -1; }
  view = (const unsigned char *)MapViewOfFile(hm, FILE_MAP_READ, 0, 0, 0);
  if (!view) { CloseHandle(hm); CloseHandle(hf); return -1; }
  rc = evl_roy3_load_buffer(e, view, (size_t)fsz.QuadPart, err, err_cap);
  UnmapViewOfFile(view);
  CloseHandle(hm);
  CloseHandle(hf);
  return rc;
#else
  int fd = open(path, O_RDONLY);
  struct stat st;
  void *view;
  int rc;
  if (fd < 0) { if (err) snprintf(err, err_cap, "cannot open %s", path); return -1; }
  if (fstat(fd, &st) != 0 || st.st_size <= 0) { close(fd); return -1; }
  view = mmap(NULL, (size_t)st.st_size, PROT_READ, MAP_PRIVATE, fd, 0);
  if (view == MAP_FAILED) { close(fd); return -1; }
  rc = evl_roy3_load_buffer(e, (const unsigned char *)view, (size_t)st.st_size, err, err_cap);
  munmap(view, (size_t)st.st_size);
  close(fd);
  return rc;
#endif
}

/* ======================================================================
   7. TLRA (.tlora) SIDE-BRANCH CARTRIDGES & KV31 SNAPSHOTS
   ====================================================================== */
static void invalidate_kv(EvlRoy3Engine *e) {
  int vl;
  size_t dirty = (size_t)(e->kv_high_water > e->kv_prefix_len ? e->kv_high_water : e->kv_prefix_len);
  if (dirty < 1U) dirty = 1U;
  if (dirty > (size_t)e->kv_cap) dirty = (size_t)e->kv_cap;
  e->kv_prefix_len = 0;
  e->kv_high_water = 0;
  for (vl = 0; vl < e->total_kv_banks; vl++) {
    memset(e->ks[vl], 0, dirty * sizeof(float));
    memset(e->vs[vl], 0, dirty * sizeof(float));
  }
}

void evl_roy3_detach_tlora(EvlRoy3Engine *e) {
  int l, i;
  if (!e || !e->loaded) return;
  for (l = 0; l < e->h.L; l++) {
    EvlRoy3Table *tabs[7];
    int k, ntabs = 6;
    tabs[0] = &e->wq[l]; tabs[1] = &e->wk[l]; tabs[2] = &e->wv[l];
    tabs[3] = &e->wo[l]; tabs[4] = &e->f1[l]; tabs[5] = &e->f2[l];
    if (e->moe_layers && e->h.has_moe && l >= e->h.moe_first) {
      tabs[6] = &e->moe_layers[l].router;
      ntabs = 7;
    }
    for (k = 0; k < ntabs; k++) {
      if (tabs[k]->lora) {
        free(tabs[k]->lora->A);
        free(tabs[k]->lora->B);
        free(tabs[k]->lora);
        tabs[k]->lora = NULL;
      }
    }
    if (e->orig_g1 && e->orig_g1[l]) memcpy(e->g1[l], e->orig_g1[l], (size_t)e->h.D * sizeof(float));
    if (e->orig_g2 && e->orig_g2[l]) memcpy(e->g2[l], e->orig_g2[l], (size_t)e->h.D * sizeof(float));
  }
  if (e->orig_gf) memcpy(e->gf, e->orig_gf, (size_t)e->h.D * sizeof(float));
  if (e->orig_train_loops >= 1) {
    e->h.train_loops = e->orig_train_loops;
    e->inference_loops = e->orig_train_loops;
    e->h.has_loopx = e->orig_has_loopx;
    e->h.loopx_scale_mode = e->orig_loopx_scale_mode;
    e->h.loopx_gamma = e->orig_loopx_gamma;
    e->loop_scales = (float *)realloc(e->loop_scales, 16U * sizeof(float));
    for (i = 0; i < 16; i++) {
      if (e->h.has_loopx && e->h.loopx_scale_mode == 2) {
        e->loop_scales[i] = (float)pow((double)e->h.loopx_gamma, (double)i);
      } else if (e->h.has_loopx && e->h.loopx_scale_mode == 1) {
        e->loop_scales[i] = (float)(1.0 / sqrt((double)(i + 1)));
      } else {
        e->loop_scales[i] = 1.0f;
      }
    }
  }
  e->pointer_copy_enabled = 1;
  e->pointer_copy_boost = 32.0f;
  invalidate_kv(e);
}

static float *dequant_tlora_rows(const unsigned char *buf, size_t *off, size_t len, int rows, int cols, int *ok) {
  size_t need = (size_t)rows * (size_t)(4 + cols);
  float *out;
  int r, c;
  if (*off + need > len) { *ok = 0; return NULL; }
  out = (float *)malloc((size_t)(rows * cols) * sizeof(float));
  if (!out) { *ok = 0; return NULL; }
  for (r = 0; r < rows; r++) {
    float sc = rd_f32(buf + *off); *off += 4;
    for (c = 0; c < cols; c++) out[r * cols + c] = (float)((signed char)buf[(*off)++]) * sc;
  }
  return out;
}

int evl_roy3_attach_tlora_buffer(EvlRoy3Engine *e, const unsigned char *buf, size_t len, char *err, size_t err_cap) {
  int ver, rank, n_ad, kv_heads = 0, moe_experts = 0, i;
  float alpha;
  unsigned int crc;
  size_t off = 40;

  if (!e || !e->loaded) { if (err) snprintf(err, err_cap, "attachLora needs a loaded model"); return -1; }
  if (!buf || len < 40) { if (err) snprintf(err, err_cap, "TLORA buffer too short"); return -1; }
  if (buf[0] != 'T' || buf[1] != 'L' || buf[2] != 'R' || buf[3] != 'A') {
    if (err) snprintf(err, err_cap, "Not a TLORA file");
    return -1;
  }
  ver = (int)buf[4];
  if (ver != 1 && ver != 2) { if (err) snprintf(err, err_cap, "Unsupported TLORA version"); return -1; }
  rank  = (int)rd_u16(buf + 6);
  alpha = rd_f32(buf + 8);
  crc   = rd_u32(buf + 12);
  if (evl_crc32_bytes(buf + 16, 16) != crc) {
    if (err) snprintf(err, err_cap, "TLORA dimension checksum mismatch");
    return -1;
  }
  {
    unsigned int tl_ctx = rd_u32(buf + 20);
    unsigned int nom_ctx = e->nominal_ctx ? e->nominal_ctx : e->h.CTX;
    int ctx_ok = e->h.use_rope ? (tl_ctx == nom_ctx || tl_ctx == e->h.CTX) : (tl_ctx == nom_ctx);
    if (rd_u32(buf + 16) != e->h.VOCAB || !ctx_ok ||
        (int)rd_u16(buf + 24) != e->h.D || (int)rd_u16(buf + 26) != e->h.L ||
        (int)rd_u16(buf + 28) != e->h.H || (int)rd_u16(buf + 30) != e->h.HID) {
      if (err) snprintf(err, err_cap, "TLORA was trained for a different ROY3 shape");
      return -1;
    }
  }
  n_ad = (int)rd_u16(buf + 32);
  if (ver == 2) {
    kv_heads = (int)rd_u16(buf + 34);
    moe_experts = (int)rd_u16(buf + 36);
  }
  if (rank <= 0 || rank > 256) { if (err) snprintf(err, err_cap, "TLORA invalid rank"); return -1; }

  evl_roy3_detach_tlora(e);
  for (i = 0; i < n_ad; i++) {
    int layer, ti, rows, cols, ok = 1;
    EvlRoy3Table *target = NULL;
    EvlLoraBranch *br;
    if (off + 4 > len) { evl_roy3_detach_tlora(e); if (err) snprintf(err, err_cap, "TLORA truncated"); return -1; }
    layer = (int)rd_u16(buf + off);
    ti    = (int)buf[off + 2];
    off += 4;
    if (layer < 0 || layer >= e->h.L || ti < 0 || ti > 6) {
      evl_roy3_detach_tlora(e);
      if (err) snprintf(err, err_cap, "TLORA invalid target");
      return -1;
    }
    if (ti == 0) { target = &e->wq[layer]; rows = e->h.D; cols = e->h.D; }
    else if (ti == 1) { target = &e->wk[layer]; rows = kv_heads ? (kv_heads * e->h.HD) : e->h.kv_dim; cols = e->h.D; }
    else if (ti == 2) { target = &e->wv[layer]; rows = kv_heads ? (kv_heads * e->h.HD) : e->h.kv_dim; cols = e->h.D; }
    else if (ti == 3) { target = &e->wo[layer]; rows = e->h.D; cols = e->h.D; }
    else if (ti == 4) { target = &e->f1[layer]; rows = e->h.HID; cols = e->h.D; }
    else if (ti == 5) { target = &e->f2[layer]; rows = e->h.D; cols = e->h.HID; }
    else {
      if (!e->h.has_moe || layer < e->h.moe_first) {
        evl_roy3_detach_tlora(e);
        if (err) snprintf(err, err_cap, "TLORA router target on non-MoE layer");
        return -1;
      }
      target = &e->moe_layers[layer].router;
      rows = moe_experts ? moe_experts : e->h.moe_experts;
      cols = e->h.D;
    }

    br = (EvlLoraBranch *)calloc(1, sizeof(EvlLoraBranch));
    br->rank = rank; br->rows = rows; br->cols = cols;
    br->scale = alpha / (float)rank;
    br->A = dequant_tlora_rows(buf, &off, len, rank, cols, &ok);
    br->B = dequant_tlora_rows(buf, &off, len, rows, rank, &ok);
    if (!ok) {
      free(br->A); free(br->B); free(br);
      evl_roy3_detach_tlora(e);
      if (err) snprintf(err, err_cap, "TLORA truncated adapter weights");
      return -1;
    }
    target->lora = br;
  }
  if (ver == 2 && off + 4 <= len) {
    int trc = evl_roy3_apply_tlora_v2_trailer(e, buf, off, len);
    if (trc < 0) {
      evl_roy3_detach_tlora(e);
      if (err) snprintf(err, err_cap, trc == -2 ? "TLORA baseCrc mismatch" : "TLORA invalid v2 trailer");
      return -1;
    }
  }
  invalidate_kv(e);
  return 0;
}

int evl_roy3_attach_tlora_file(EvlRoy3Engine *e, const char *path, char *err, size_t err_cap) {
  FILE *fp = fopen(path, "rb");
  long sz;
  unsigned char *buf;
  int rc;
  if (!fp) { if (err) snprintf(err, err_cap, "cannot open tlora %s", path); return -1; }
  fseek(fp, 0, SEEK_END); sz = ftell(fp); fseek(fp, 0, SEEK_SET);
  if (sz <= 0) { fclose(fp); return -1; }
  buf = (unsigned char *)malloc((size_t)sz);
  if (!buf) { fclose(fp); return -1; }
  if (fread(buf, 1, (size_t)sz, fp) != (size_t)sz) { free(buf); fclose(fp); return -1; }
  fclose(fp);
  rc = evl_roy3_attach_tlora_buffer(e, buf, (size_t)sz, err, err_cap);
  free(buf);
  return rc;
}

size_t evl_roy3_export_kv31(const EvlRoy3Engine *e, int seq_len, unsigned char **out_buf) {
  int kd = e->h.kv_dim, banks = e->total_kv_banks, l, t;
  size_t per_tok = (size_t)(4 + kd);
  size_t total = 12U + (size_t)banks * (size_t)seq_len * 2U * per_tok;
  unsigned char *b;
  size_t off = 12;
  if (seq_len < 0) seq_len = 0;
  if (seq_len > (int)e->h.CTX) seq_len = (int)e->h.CTX;
  total = 12U + (size_t)banks * (size_t)seq_len * 2U * per_tok;
  b = (unsigned char *)malloc(total);
  if (!b) return 0;
  b[0] = 'K'; b[1] = 'V'; b[2] = '3'; b[3] = '1';
  wr_u16(b + 4, (unsigned short)kd);
  wr_u16(b + 6, (unsigned short)banks);
  wr_u32(b + 8, (unsigned int)seq_len);
  for (l = 0; l < banks; l++) {
    for (t = 0; t < seq_len; t++) {
      wr_f32(b + off, e->ks[l][t]); off += 4;
      memcpy(b + off, e->kc[l] + (size_t)t * (size_t)kd, (size_t)kd); off += (size_t)kd;
      wr_f32(b + off, e->vs[l][t]); off += 4;
      memcpy(b + off, e->vc[l] + (size_t)t * (size_t)kd, (size_t)kd); off += (size_t)kd;
    }
  }
  *out_buf = b;
  return total;
}

int evl_roy3_import_kv31(EvlRoy3Engine *e, const unsigned char *buf, size_t len, char *err, size_t err_cap) {
  int kd, banks, seq_len, l, t;
  size_t off = 12, need;
  if (!buf || len < 12 || buf[0] != 'K' || buf[1] != 'V' || buf[2] != '3' || buf[3] != '1') {
    if (err) snprintf(err, err_cap, "Not a KV31 file");
    return -1;
  }
  kd      = (int)rd_u16(buf + 4);
  banks   = (int)rd_u16(buf + 6);
  seq_len = (int)rd_u32(buf + 8);
  if (kd != e->h.kv_dim || (banks != e->total_kv_banks && banks != e->h.L) || seq_len > (int)e->h.CTX) {
    if (err) snprintf(err, err_cap, "KV31 dimensions mismatch");
    return -1;
  }
  need = 12U + (size_t)banks * (size_t)seq_len * 2U * (size_t)(4 + kd);
  if (len < need) { if (err) snprintf(err, err_cap, "KV31 truncated"); return -1; }
  if (seq_len > e->kv_cap && evl_roy3_ensure_cap(e, seq_len) < 0) {
    if (err) snprintf(err, err_cap, "KV31 out of memory");
    return -1;
  }
  if (seq_len > e->kv_high_water) e->kv_high_water = seq_len;
  for (l = 0; l < banks; l++) {
    for (t = 0; t < seq_len; t++) {
      e->ks[l][t] = rd_f32(buf + off); off += 4;
      memcpy(e->kc[l] + (size_t)t * (size_t)kd, buf + off, (size_t)kd); off += (size_t)kd;
      e->vs[l][t] = rd_f32(buf + off); off += 4;
      memcpy(e->vc[l] + (size_t)t * (size_t)kd, buf + off, (size_t)kd); off += (size_t)kd;
    }
  }
  e->kv_prefix_len = seq_len;
  return seq_len;
}

/* ======================================================================
   8. HARDWARE MAX-CTX PROBE, DEMAND-GROWN KV & TRANSFORMER FORWARD STEP
   ====================================================================== */
static void query_host_ram_bytes(unsigned long long *out_free, unsigned long long *out_total) {
#if defined(_WIN32)
  MEMORYSTATUSEX ms;
  ms.dwLength = sizeof(ms);
  if (GlobalMemoryStatusEx(&ms)) {
    *out_free = (unsigned long long)ms.ullAvailPhys;
    *out_total = (unsigned long long)ms.ullTotalPhys;
    return;
  }
#elif defined(_SC_PHYS_PAGES) && defined(_SC_PAGESIZE)
  long pg = sysconf(_SC_PAGESIZE);
  long tot = sysconf(_SC_PHYS_PAGES);
#if defined(_SC_AVPHYS_PAGES)
  long av = sysconf(_SC_AVPHYS_PAGES);
#else
  long av = tot / 2;
#endif
  if (pg > 0 && tot > 0) {
    *out_total = (unsigned long long)tot * (unsigned long long)pg;
    *out_free = (av > 0 ? (unsigned long long)av : ((unsigned long long)tot / 2ULL)) * (unsigned long long)pg;
    return;
  }
#endif
  *out_free = 512ULL * 1024ULL * 1024ULL;
  *out_total = 1024ULL * 1024ULL * 1024ULL;
}

unsigned int evl_roy3_probe_hw_max_ctx(const EvlRoy3Header *h) {
  unsigned long long free_b = 0, total_b = 0, reserve_b, usable_b, bpt, fit;
  unsigned long long MB = 1024ULL * 1024ULL;
  unsigned int nom;
  if (!h) return 256U;
  nom = h->CTX >= 16U ? h->CTX : 16U;
  if (!h->use_rope) return nom;
  query_host_ram_bytes(&free_b, &total_b);
  reserve_b = total_b / 12ULL; /* ~8.3% OS/desktop anti-freeze safety buffer */
  if (reserve_b < 512ULL * MB) reserve_b = 512ULL * MB;
  if (reserve_b > 2048ULL * MB) reserve_b = 2048ULL * MB;
  if (free_b <= reserve_b + 64ULL * MB) reserve_b = (free_b / 5ULL > 16ULL * MB) ? (free_b / 5ULL) : (16ULL * MB);
  usable_b = free_b > reserve_b ? (free_b - reserve_b) : (16ULL * MB);
  /* 32-bit address space guard */
  if (sizeof(size_t) <= 4 && usable_b > 1280ULL * MB) usable_b = 1280ULL * MB;
  bpt = (unsigned long long)(h->L * (h->train_loops > 0 ? h->train_loops : 1)) * (unsigned long long)(2 * h->kv_dim + 8) +
        (unsigned long long)(4 * h->HD + 4);
  if (bpt < 64ULL) bpt = 64ULL;
  fit = usable_b / bpt;
  if (fit >= 1048576ULL) return 1048576U;
  if (fit <= (unsigned long long)nom) return nom;
  return (unsigned int)((fit >> 6) << 6);
}

int evl_roy3_ensure_cap(EvlRoy3Engine *e, int need_len) {
  int next_cap, vl, p, i, half, kd;
  size_t bs_len;
  double base, nom;
  if (!e || !e->loaded) return -1;
  if (need_len <= e->kv_cap) {
    if (need_len > e->kv_high_water) e->kv_high_water = need_len;
    return e->kv_cap;
  }
  if (need_len > (int)e->h.CTX) return -1;
  next_cap = e->kv_cap > 256 ? e->kv_cap : 256;
  while (next_cap < need_len) {
    next_cap = next_cap < 65536 ? (next_cap * 2) : (next_cap + 65536);
  }
  if (next_cap > (int)e->h.CTX) next_cap = (int)e->h.CTX;

  kd = e->h.kv_dim;
  for (vl = 0; vl < e->total_kv_banks; vl++) {
    signed char *nk = (signed char *)calloc((size_t)next_cap * (size_t)kd, 1);
    signed char *nv = (signed char *)calloc((size_t)next_cap * (size_t)kd, 1);
    float *nks = (float *)calloc((size_t)next_cap, sizeof(float));
    float *nvs = (float *)calloc((size_t)next_cap, sizeof(float));
    if (!nk || !nv || !nks || !nvs) { free(nk); free(nv); free(nks); free(nvs); return -1; }
    if (e->kv_high_water > 0) {
      size_t keep = (size_t)(e->kv_high_water < e->kv_cap ? e->kv_high_water : e->kv_cap);
      memcpy(nk, e->kc[vl], keep * (size_t)kd);
      memcpy(nv, e->vc[vl], keep * (size_t)kd);
      memcpy(nks, e->ks[vl], keep * sizeof(float));
      memcpy(nvs, e->vs[vl], keep * sizeof(float));
    }
    free(e->kc[vl]); free(e->vc[vl]); free(e->ks[vl]); free(e->vs[vl]);
    e->kc[vl] = nk; e->vc[vl] = nv; e->ks[vl] = nks; e->vs[vl] = nvs;
  }

  if (e->h.use_rope) {
    float *nc, *ns;
    half = e->h.HD >> 1;
    base = (e->h.has_rope_base && e->h.rope_base > 0.0f) ? (double)e->h.rope_base : 10000.0;
    nom = (double)(e->nominal_ctx > 0U ? e->nominal_ctx : 256U);
    if ((double)next_cap > nom && e->h.HD > 2) {
      base = base * pow((double)next_cap / nom, (double)e->h.HD / (double)(e->h.HD - 2));
    }
    nc = (float *)malloc((size_t)next_cap * (size_t)half * sizeof(float));
    ns = (float *)malloc((size_t)next_cap * (size_t)half * sizeof(float));
    if (!nc || !ns) { free(nc); free(ns); return -1; }
    for (p = 0; p < next_cap; p++) {
      for (i = 0; i < half; i++) {
        double theta = (double)p * pow(base, (-2.0 * (double)i) / (double)e->h.HD);
        nc[p * half + i] = (float)cos(theta);
        ns[p * half + i] = (float)sin(theta);
      }
    }
    free(e->rope_cos); free(e->rope_sin);
    e->rope_cos = nc; e->rope_sin = ns;
  }

  bs_len = (size_t)((unsigned int)next_cap > e->h.VOCAB ? (unsigned int)next_cap : e->h.VOCAB);
  free(e->bs);
  e->bs = (float *)calloc(bs_len, sizeof(float));
  if (!e->bs) return -1;
  e->kv_cap = next_cap;
  if (need_len > e->kv_high_water) e->kv_high_water = need_len;
  return next_cap;
}
static void rms_norm(const float *x, const float *g, float *y, int D) {
  double s = 0.0;
  int i;
  float inv;
  for (i = 0; i < D; i++) s += (double)x[i] * (double)x[i];
  inv = (float)(1.0 / sqrt(s / (double)D + 1e-5));
  for (i = 0; i < D; i++) y[i] = x[i] * inv * g[i];
}

static float store_kv_vec(signed char *dst, const float *src, int n) {
  float big = 0.0f, k;
  int i;
  for (i = 0; i < n; i++) {
    float v = src[i] < 0.0f ? -src[i] : src[i];
    if (v > big) big = v;
  }
  if (big < 1e-20f) big = 1e-20f;
  k = 127.0f / big;
  for (i = 0; i < n; i++) {
    float v = src[i] * k;
    int q = (int)(v < 0.0f ? (v - 0.5f) : (v + 0.5f));
    dst[i] = (signed char)q;
  }
  return big / 127.0f;
}

static void apply_rope(const EvlRoy3Engine *e, float *vec, int p, int n_heads) {
  int HD = e->h.HD, half = HD >> 1, base = p * half, h, i;
  for (h = 0; h < n_heads; h++) {
    int ho = h * HD;
    for (i = 0; i < half; i++) {
      float c = e->rope_cos[base + i], s = e->rope_sin[base + i];
      float a = vec[ho + 2 * i], b = vec[ho + 2 * i + 1];
      vec[ho + 2 * i]     = a * c - b * s;
      vec[ho + 2 * i + 1] = a * s + b * c;
    }
  }
}

void evl_roy3_reset(EvlRoy3Engine *e) {
  if (!e) return;
  e->kv_prefix_len = 0;
  e->prev_tok = 0;
  e->last_tok = 0;
}

void evl_roy3_step(EvlRoy3Engine *e, int tok, int p, int need_logits) {
  int D = e->h.D, L = e->h.L, H = e->h.H, HD = e->h.HD, HID = e->h.HID;
  int kd = e->h.kv_dim, kvH = e->h.kv_heads, kvGroup = H / kvH;
  int n_loops = e->h.train_loops, pass, l, h, i, j;
  int smelt = (e->h.has_loopx && e->h.loopx_to > 0);
  float att_div = (float)sqrt((double)HD);

  if (!e->loaded || tok < 0 || tok >= (int)e->h.VOCAB || p < 0 || p >= (int)e->h.CTX) return;
  if (p >= e->kv_cap && evl_roy3_ensure_cap(e, p + 1) < 0) return;
  if (p + 1 > e->kv_high_water) e->kv_high_water = p + 1;
  e->prev_tok = e->last_tok;
  e->last_tok = tok;

  /* Token (+ optional fixed position) embedding */
  {
    const signed char *ew = e->emb.w_pad + (size_t)tok * e->emb.stride;
    float es = e->emb.scale[tok];
    if (e->h.use_rope) {
      for (i = 0; i < D; i++) e->bx[i] = (float)ew[i] * es;
    } else {
      const signed char *pw = e->pos.w_pad + (size_t)p * e->pos.stride;
      float ps = e->pos.scale[p];
      for (i = 0; i < D; i++) e->bx[i] = (float)ew[i] * es + (float)pw[i] * ps;
    }
  }

  for (pass = 0; pass < n_loops; pass++) {
    float vsc = e->loop_scales[pass];
    for (l = 0; l < L; l++) {
      int vl = pass * L + l;
      signed char *kcl, *vcl;
      float *ksl, *vsl;
      if (smelt && pass > 0 && (l < e->h.loopx_from || l >= e->h.loopx_to)) continue;

      rms_norm(e->bx, e->g1[l], e->bh, D);
      run_matvec(e, &e->wk[l], e->bh, e->bt);
      if (e->h.use_rope) apply_rope(e, e->bt, p, kvH);
      e->ks[vl][p] = store_kv_vec(e->kc[vl] + (size_t)p * (size_t)kd, e->bt, kd);

      run_matvec(e, &e->wv[l], e->bh, e->bt);
      e->vs[vl][p] = store_kv_vec(e->vc[vl] + (size_t)p * (size_t)kd, e->bt, kd);

      run_matvec(e, &e->wq[l], e->bh, e->bq);
      if (e->h.use_rope) apply_rope(e, e->bq, p, H);

      kcl = e->kc[vl]; vcl = e->vc[vl]; ksl = e->ks[vl]; vsl = e->vs[vl];
      for (h = 0; h < H; h++) {
        int hOff = h * HD, kvOff = (h / kvGroup) * HD;
        float big = -1e30f;
        double sum = 0.0;
        for (j = 0; j <= p; j++) {
          const signed char *kp = kcl + (size_t)j * (size_t)kd + kvOff;
          float s = 0.0f;
          for (i = 0; i < HD; i++) s += e->bq[hOff + i] * (float)kp[i];
          s = (s * ksl[j]) / att_div;
          e->bs[j] = s;
          if (s > big) big = s;
        }
        for (j = 0; j <= p; j++) {
          float diff = e->bs[j] - big;
          e->bs[j] = (diff < -60.0f) ? 0.0f : (float)exp((double)diff);
          sum += (double)e->bs[j];
        }
        for (i = 0; i < HD; i++) e->ba[hOff + i] = 0.0f;
        for (j = 0; j <= p; j++) {
          const signed char *vp;
          float wgt;
          if (e->bs[j] == 0.0f) continue;
          vp = vcl + (size_t)j * (size_t)kd + kvOff;
          wgt = (float)(((double)e->bs[j] * (double)vsl[j]) / sum);
          for (i = 0; i < HD; i++) e->ba[hOff + i] += wgt * (float)vp[i];
        }
      }

      run_matvec(e, &e->wo[l], e->ba, e->bt);
      for (i = 0; i < D; i++) e->bx[i] += e->bt[i] * vsc;

      rms_norm(e->bx, e->g2[l], e->bh, D);
      if (e->h.has_moe && l >= e->h.moe_first) {
        EvlRoy3MoeLayer *ml = &e->moe_layers[l];
        int NE = e->h.moe_experts, K = e->h.moe_topk, EH = e->h.moe_exp_hid;
        int sel[64], k, ex, m;
        double gt[64], mx = -1e30, gsum = 0.0;
        run_matvec(e, &ml->router, e->bh, e->b_route);
        for (k = 0; k < K; k++) {
          int best = -1;
          float bv = -1e30f;
          for (ex = 0; ex < NE; ex++) {
            int taken = 0;
            float v;
            for (m = 0; m < k; m++) if (sel[m] == ex) { taken = 1; break; }
            if (taken) continue;
            v = e->b_route[ex] + ml->bias[ex];
            if (best < 0 || v > bv) { bv = v; best = ex; }
          }
          sel[k] = best;
          if ((double)e->b_route[best] > mx) mx = (double)e->b_route[best];
        }
        for (k = 0; k < K; k++) { gt[k] = exp((double)e->b_route[sel[k]] - mx); gsum += gt[k]; }
        for (i = 0; i < D; i++) e->bt[i] = 0.0f;
        for (k = 0; k < K; k++) {
          float g = (float)(gt[k] / gsum);
          ex = sel[k];
          run_matvec(e, &ml->f1[ex], e->bh, e->bm_e);
          for (i = 0; i < EH; i++) {
            if (e->bm_e[i] < 0.0f) e->bm_e[i] = 0.0f;
            else if (e->h.has_relu2) e->bm_e[i] = e->bm_e[i] * e->bm_e[i];
          }
          run_matvec_sparse(e, &ml->f2[ex], e->bm_e, e->bt_e);
          for (i = 0; i < D; i++) e->bt[i] += g * e->bt_e[i];
        }
      } else {
        run_matvec(e, &e->f1[l], e->bh, e->bm);
        for (i = 0; i < HID; i++) {
          if (e->bm[i] < 0.0f) e->bm[i] = 0.0f;
          else if (e->h.has_relu2) e->bm[i] = e->bm[i] * e->bm[i];
        }
        if (e->h.has_engram && l <= 1 && e->last_tok != 0) {
          int slots = e->h.eg_slots;
          int key = ((slots & (slots - 1)) == 0)
                      ? ((e->prev_tok * 131 + e->last_tok) & (slots - 1))
                      : ((e->prev_tok * 131 + e->last_tok) % slots);
          const float *ev = e->eg_vecs + key * e->h.eg_dim;
          int n = e->h.eg_dim < D ? e->h.eg_dim : D;
          for (i = 0; i < n; i++) e->bx[i] += ev[i];
        }
        run_matvec_sparse(e, &e->f2[l], e->bm, e->bt);
      }
      for (i = 0; i < D; i++) e->bx[i] += e->bt[i] * vsc;
    }
  }

  if (!need_logits) return;
  rms_norm(e->bx, e->gf, e->bh, D);
  if (need_logits == 1) run_matvec(e, &e->emb, e->bh, e->score);
  if (e->h.has_heads && e->h.n_heads > 0) {
    run_matvec(e, &e->head_w, e->bh, e->head_out);
    for (i = 0; i < e->h.n_heads; i++) e->head_out[i] += e->head_b[i];
  }
}

static int extract_quoted_span_c(const char *prompt, char *out, size_t cap) {
  const char *p = prompt;
  if (!prompt || cap < 8) return 0;
  while (*p) {
    if (*p == '"') {
      const char *end = p + 1;
      size_t n = 0;
      while (*end && *end != '"' && *end != '\r' && *end != '\n') { end++; n++; }
      if (*end == '"' && n >= 6 && n <= 140 && n + 1 < cap) {
        memcpy(out, p + 1, n);
        out[n] = '\0';
        return 1;
      }
    }
    p++;
  }
  p = prompt;
  while (*p) {
    if (*p == '\'' && (p == prompt || p[-1] == ' ' || p[-1] == '\t' || p[-1] == '(')) {
      const char *end = p + 1;
      size_t n = 0;
      while (*end && *end != '\'' && *end != '\r' && *end != '\n') { end++; n++; }
      if (*end == '\'' && n >= 6 && n <= 140 && n + 1 < cap) {
        memcpy(out, p + 1, n);
        out[n] = '\0';
        return 1;
      }
    }
    p++;
  }
  return 0;
}

static const char *rfind_substr_c(const char *hay, const char *needle) {
  const char *last = NULL, *cur = hay;
  size_t nlen = strlen(needle);
  if (!nlen) return NULL;
  while ((cur = strstr(cur, needle)) != NULL) {
    last = cur;
    cur += 1;
  }
  return last;
}

static void apply_pointer_copy_c(EvlRoy3Engine *e, const char *gen_str, const char *span_str) {
  const char *tags[2] = { "<title>", "<h1>" };
  const char *closes[2] = { "</title>", "</h1>" };
  size_t span_len = strlen(span_str);
  int t;
  float boost = e->pointer_copy_boost > 0.0f ? e->pointer_copy_boost : 32.0f;
  for (t = 0; t < 2; t++) {
    const char *hit = rfind_substr_c(gen_str, tags[t]);
    if (hit) {
      const char *after = hit + strlen(tags[t]);
      size_t alen = strlen(after);
      int rem_ids[32];
      if (alen < span_len && strncmp(span_str, after, alen) == 0) {
        int nr = evl_roy3_encode(e, span_str + alen, rem_ids, 8);
        if (nr > 0 && rem_ids[0] >= 0 && rem_ids[0] < (int)e->h.VOCAB) {
          e->score[rem_ids[0]] += boost;
          return;
        }
      } else if (alen == span_len && strcmp(after, span_str) == 0) {
        int nc = evl_roy3_encode(e, closes[t], rem_ids, 8);
        if (nc > 0 && rem_ids[0] >= 0 && rem_ids[0] < (int)e->h.VOCAB) {
          e->score[rem_ids[0]] += boost * 0.5f;
          return;
        }
      }
    }
  }
}

static int c_starts_with_ci(const char *s, const char *pfx) {
  while (*pfx) {
    char a = *s++, b = *pfx++;
    if (a >= 'A' && a <= 'Z') a = (char)(a + 32);
    if (b >= 'A' && b <= 'Z') b = (char)(b + 32);
    if (a != b) return 0;
  }
  return 1;
}

static int c_contains_ci(const char *hay, const char *needle) {
  size_t nl = strlen(needle);
  const char *p;
  if (!nl) return 1;
  for (p = hay; *p; p++) {
    if (c_starts_with_ci(p, needle)) return 1;
  }
  return 0;
}

/* 0 = free, 1 = html, 2 = js, 3 = json */
static int infer_prompt_mode_c(const char *prompt) {
  const char *p = prompt ? prompt : "";
  while (*p == ' ' || *p == '\t' || *p == '\r' || *p == '\n') p++;
  if (strncmp(p, "[TRACKER_LLM]", 13) == 0) return 3;
  if (strncmp(p, "[THREE_SCENE]", 13) == 0 || strncmp(p, "[WEB_APP]", 9) == 0 || strncmp(p, "[CINEMA]", 8) == 0) return 1;
  if (c_contains_ci(p, "single html") || c_contains_ci(p, "standalone html") || c_contains_ci(p, "self-contained html") || c_contains_ci(p, "html5 website")) return 1;
  if (strncmp(p, "[CODE_JS]", 9) == 0 || c_contains_ci(p, "javascript function") || c_contains_ci(p, "es6 module")) return 2;
  return 0;
}

static int c_is_ready_for_eos(int mode, const char *gen_str) {
  int brace = 0, paren = 0, bracket = 0, fences = 0, non_ws = 0;
  int in_sq = 0, in_dq = 0, in_bt = 0, in_lc = 0, in_bc = 0;
  size_t i, n;
  if (mode == 0 || !gen_str) return 1;
  n = strlen(gen_str);
  for (i = 0; i < n; i++) {
    char ch = gen_str[i];
    char nx = (i + 1 < n) ? gen_str[i + 1] : '\0';
    if ((unsigned char)ch > 32U) non_ws++;
    if (in_lc) { if (ch == '\n') in_lc = 0; continue; }
    if (in_bc) { if (ch == '*' && nx == '/') { in_bc = 0; i++; } continue; }
    if (in_sq) { if (ch == '\\') { i++; continue; } if (ch == '\'') in_sq = 0; continue; }
    if (in_dq) { if (ch == '\\') { i++; continue; } if (ch == '"') in_dq = 0; continue; }
    if (in_bt) { if (ch == '\\') { i++; continue; } if (ch == '`') in_bt = 0; continue; }
    if (ch == '`' && nx == '`' && i + 2 < n && gen_str[i + 2] == '`') { fences++; i += 2; continue; }
    if (ch == '/' && nx == '/') { in_lc = 1; i++; continue; }
    if (ch == '/' && nx == '*') { in_bc = 1; i++; continue; }
    if (ch == '\'') in_sq = 1;
    else if (ch == '"') in_dq = 1;
    else if (ch == '`') in_bt = 1;
    else if (ch == '{') brace++;
    else if (ch == '}') brace--;
    else if (ch == '(') paren++;
    else if (ch == ')') paren--;
    else if (ch == '[') bracket++;
    else if (ch == ']') bracket--;
  }
  if (non_ws < 8 || in_sq || in_dq || in_bt || in_lc || in_bc || (fences & 1)) return 0;
  if (mode == 1) {
    if (!c_contains_ci(gen_str, "<html") && !c_contains_ci(gen_str, "<!doctype")) return 0;
    if (!c_contains_ci(gen_str, "<script")) return 0;
    if (!c_contains_ci(gen_str, "</script>")) return 0;
    if (!c_contains_ci(gen_str, "</html>")) return 0;
    return 1;
  }
  if (mode == 2) {
    if (brace != 0 || paren != 0 || bracket != 0) return 0;
    return (strchr(gen_str, '}') != NULL || strchr(gen_str, ';') != NULL) ? 1 : 0;
  }
  if (mode == 3) {
    return (brace == 0 && bracket == 0 && strchr(gen_str, '{') != NULL && strchr(gen_str, '}') != NULL) ? 1 : 0;
  }
  return 1;
}

static void apply_syntax_guard_c(EvlRoy3Engine *e, int mode, const char *gen_str, int step_idx) {
  int v;
  if (mode == 0 || !e->vocab.loaded) return;
  if (!c_is_ready_for_eos(mode, gen_str ? gen_str : "")) {
    e->score[1] = -1e30f;
  }
  if (mode == 2 && step_idx < 6) {
    for (v = 2; v < e->vocab.count && v < (int)e->h.VOCAB; v++) {
      const char *tk = e->vocab.tokens[v];
      while (*tk == ' ' || *tk == '\n' || *tk == '\r' || *tk == '\t') tk++;
      if (c_starts_with_ci(tk, "<!doctype") || c_starts_with_ci(tk, "<html") || c_starts_with_ci(tk, "<head") ||
          c_starts_with_ci(tk, "<meta") || c_starts_with_ci(tk, "<style") || c_starts_with_ci(tk, "<div") ||
          c_starts_with_ci(tk, "<title") || (tk[0] == '<' && tk[1] == '\0')) {
        e->score[v] = -1e30f;
      } else if (step_idx == 0 && (c_starts_with_ci(tk, "function") || c_starts_with_ci(tk, "const ") ||
                 c_starts_with_ci(tk, "var ") || c_starts_with_ci(tk, "let ") || c_starts_with_ci(tk, "export ") ||
                 c_starts_with_ci(tk, "```js"))) {
        e->score[v] += 4.0f;
      }
    }
  } else if (mode == 1 && step_idx == 0) {
    for (v = 2; v < e->vocab.count && v < (int)e->h.VOCAB; v++) {
      const char *tk = e->vocab.tokens[v];
      while (*tk == ' ' || *tk == '\n' || *tk == '\r' || *tk == '\t') tk++;
      if (c_starts_with_ci(tk, "<!doctype")) e->score[v] += 6.0f;
    }
  } else if (mode == 1 && step_idx >= 2 && gen_str && strlen(gen_str) > 24) {
    for (v = 2; v < e->vocab.count && v < (int)e->h.VOCAB; v++) {
      const char *tk = e->vocab.tokens[v];
      if (c_contains_ci(tk, "<!doctype") || c_contains_ci(tk, "<html")) e->score[v] = -1e30f;
    }
  }
}

int evl_roy3_think(EvlRoy3Engine *e, const char *prompt, int max_new_tokens, EvlThinkResult *res) {
  int *ptoks, *out_toks;
  int n_ptoks, p, i, limit, steps = 0;
  float min_m = 1e9f, sum_m = 0.0f;
  double t0, t1, t2;
  size_t cap_chars;
  char span_buf[160];
  int has_span = 0;
  int guard_mode = 0;
  int need_track = 0;
  char *gen_track = NULL;
  size_t gen_len = 0, gen_cap = 0;

  memset(res, 0, sizeof(*res));
  if (!e || !e->loaded) return -1;

  if (e->pointer_copy_enabled && prompt) {
    has_span = extract_quoted_span_c(prompt, span_buf, sizeof(span_buf));
  }
  if (e->syntax_guard_enabled && prompt) {
    guard_mode = infer_prompt_mode_c(prompt);
  }
  need_track = (has_span || guard_mode != 0) ? 1 : 0;
  if (need_track) {
    gen_cap = (size_t)(max_new_tokens > 0 ? max_new_tokens : 64) * 16U + 256U;
    gen_track = (char *)malloc(gen_cap);
    if (gen_track) gen_track[0] = '\0';
    else { has_span = 0; guard_mode = 0; need_track = 0; }
  }

  {
    size_t plen = prompt ? strlen(prompt) : 0U;
    size_t max_ptoks = plen + 16U;
    int max_prompt_budget = (int)e->h.CTX - (max_new_tokens > 0 ? max_new_tokens : 0) - 8;
    if (max_prompt_budget < 16) max_prompt_budget = (int)e->h.CTX - 2;
    if (max_prompt_budget < 2) max_prompt_budget = 2;
    if (max_ptoks > (size_t)e->h.CTX) max_ptoks = (size_t)e->h.CTX;
    if (max_ptoks < 16U) max_ptoks = 16U;
    ptoks = (int *)malloc(max_ptoks * sizeof(int));
    out_toks = (int *)malloc((size_t)(max_new_tokens > 0 ? max_new_tokens : 1) * sizeof(int));
    if (!ptoks || !out_toks) { free(ptoks); free(out_toks); free(gen_track); return -1; }
    n_ptoks = evl_roy3_encode(e, prompt ? prompt : "", ptoks, (int)max_ptoks - 1);
    if (n_ptoks > max_prompt_budget) n_ptoks = max_prompt_budget;
  }
  p = e->kv_prefix_len;

  t0 = evl_now_ms();
  for (i = 0; i < n_ptoks && p < (int)e->h.CTX - 2; i++, p++) {
    evl_roy3_step(e, ptoks[i], p, 0); /* skip LM head during prefill! */
  }
  evl_roy3_step(e, 1, p++, (max_new_tokens == 0) ? 2 : 1);
  t1 = evl_now_ms();

  res->prompt_tokens = n_ptoks;
  res->prefill_ms = t1 - t0;
  res->n_heads = e->h.n_heads < 32 ? e->h.n_heads : 32;
  for (i = 0; i < res->n_heads; i++) {
    float hv = e->head_out[i];
    float cl = hv < -30.0f ? -30.0f : (hv > 30.0f ? 30.0f : hv);
    res->heads_raw[i]  = hv;
    res->heads_prob[i] = (float)(1.0 / (1.0 + exp((double)(-cl))));
  }

  limit = p + (max_new_tokens < 0 ? 32 : max_new_tokens);
  if (limit > (int)e->h.CTX) limit = (int)e->h.CTX;

  {
    int n_out = 0;
    for (; p < limit; p++) {
      int best = 1, second = (e->h.VOCAB > 2U ? 2 : 1);
      float margin;
      e->score[0] = -1e30f;
      if (guard_mode != 0 && gen_track) {
        apply_syntax_guard_c(e, guard_mode, gen_track, n_out);
      }
      if (has_span && gen_track) {
        apply_pointer_copy_c(e, gen_track, span_buf);
      }
      if (second != best && e->score[second] > e->score[best]) { best = 2; second = 1; }
      for (i = 3; i < (int)e->h.VOCAB; i++) {
        float s = e->score[i];
        if (s > e->score[best]) { second = best; best = i; }
        else if (s > e->score[second]) { second = i; }
      }
      margin = e->score[best] - e->score[second];
      if (margin < min_m) min_m = margin;
      sum_m += margin;
      steps++;
      if (best <= 1) break;
      out_toks[n_out++] = best;
      if (need_track && gen_track) {
        char piece[1024];
        size_t plen_tok;
        evl_roy3_decode(e, &best, 1, piece, sizeof(piece));
        plen_tok = strlen(piece);
        if (gen_len + plen_tok + 2U >= gen_cap) {
          size_t next_gcap = gen_cap * 2U + plen_tok + 256U;
          char *grown = (char *)realloc(gen_track, next_gcap);
          if (grown) { gen_track = grown; gen_cap = next_gcap; }
        }
        if (gen_len + plen_tok + 2U < gen_cap) {
          memcpy(gen_track + gen_len, piece, plen_tok + 1U);
          gen_len += plen_tok;
        }
        if (guard_mode == 1 && gen_len > 32U && c_contains_ci(gen_track + (gen_len > 24U ? gen_len - 24U : 0U), "</html>") && c_is_ready_for_eos(1, gen_track)) {
          break;
        }
      }
      evl_roy3_step(e, best, p, 1);
    }
    t2 = evl_now_ms();

    res->steps = steps;
    res->min_margin = steps ? min_m : 0.0f;
    res->avg_margin = steps ? (sum_m / (float)steps) : 0.0f;
    res->decode_ms  = t2 - t1;

    cap_chars = 128U;
    for (i = 0; i < n_out; i++) {
      int tid = out_toks[i];
      if (e->vocab.loaded && tid > 1 && tid < e->vocab.count) {
        cap_chars += (size_t)e->vocab.lengths[tid] + 1U;
      } else {
        cap_chars += 4U;
      }
    }
    res->text = (char *)malloc(cap_chars);
    evl_roy3_decode(e, out_toks, n_out, res->text, cap_chars);
  }

  free(gen_track);
  free(ptoks);
  free(out_toks);
  return 0;
}

void evl_think_result_free(EvlThinkResult *res) {
  if (!res) return;
  free(res->text);
  memset(res, 0, sizeof(*res));
}
