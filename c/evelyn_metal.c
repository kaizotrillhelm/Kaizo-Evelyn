/* evelyn_metal.c - Sovereign Bare-Metal ROY3 Engine ("Silicon Chameleon") CLI, Benchmark & 127.0.0.1 Daemon.
   Runs standalone on legacy (< 2010) and modern PCs with zero runtime dependencies,
   or serves OpenAI + ROY3 endpoints strictly on 127.0.0.1 for js/evelyn_llm.js & js/evelyn_metal_bridge.js. */
#include "evelyn_roy3.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#if defined(_WIN32)
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
typedef SOCKET evl_sock_t;
#define EVL_BAD_SOCK INVALID_SOCKET
static void sock_close(evl_sock_t s) { closesocket(s); }
#else
#include <arpa/inet.h>
#include <netinet/in.h>
#include <sys/socket.h>
#include <unistd.h>
typedef int evl_sock_t;
#define EVL_BAD_SOCK (-1)
static void sock_close(evl_sock_t s) { close(s); }
#endif

static void json_escape(const char *in, char *out, size_t cap) {
  size_t i = 0, j = 0;
  if (!in) in = "";
  while (in[i] && j + 7 < cap) {
    unsigned char c = (unsigned char)in[i++];
    if (c == '"' || c == '\\') { out[j++] = '\\'; out[j++] = (char)c; }
    else if (c == '\n') { out[j++] = '\\'; out[j++] = 'n'; }
    else if (c == '\r') { out[j++] = '\\'; out[j++] = 'r'; }
    else if (c == '\t') { out[j++] = '\\'; out[j++] = 't'; }
    else if (c >= 32 && c < 127) { out[j++] = (char)c; }
    else {
      snprintf(out + j, 7, "\\u%04x", (unsigned int)c);
      j += 6;
    }
  }
  out[j] = '\0';
}

/* Minimal JSON string field extractor (handles escaped quotes/newlines) */
static int json_get_str(const char *json, const char *key, char *out, size_t cap) {
  char pat[64];
  const char *p;
  size_t j = 0;
  snprintf(pat, sizeof(pat), "\"%s\"", key);
  p = strstr(json, pat);
  if (!p) return 0;
  /* Find the LAST occurrence when extracting "content" from chat messages[] so latest user message wins! */
  if (strcmp(key, "content") == 0) {
    const char *next;
    while ((next = strstr(p + 1, pat)) != NULL) p = next;
  }
  p += strlen(pat);
  while (*p && (*p == ' ' || *p == '\t' || *p == '\r' || *p == '\n' || *p == ':')) p++;
  if (*p != '"') return 0;
  p++;
  while (*p && *p != '"' && j + 2 < cap) {
    char c = *p++;
    if (c == '\\' && *p) {
      char e = *p++;
      if (e == 'n') c = '\n';
      else if (e == 'r') c = '\r';
      else if (e == 't') c = '\t';
      else c = e;
    }
    out[j++] = c;
  }
  out[j] = '\0';
  return 1;
}

static int json_get_int(const char *json, const char *key, int def_val) {
  char pat[64];
  const char *p;
  snprintf(pat, sizeof(pat), "\"%s\"", key);
  p = strstr(json, pat);
  if (!p) return def_val;
  p += strlen(pat);
  while (*p && (*p == ' ' || *p == '\t' || *p == ':')) p++;
  if (*p == '-' || (*p >= '0' && *p <= '9')) return atoi(p);
  return def_val;
}

static int parse_tier_arg(const char *s, EvlKernelTier *out) {
  if (!s) return 0;
  if (strcmp(s, "scalar") == 0 || strcmp(s, "c89") == 0 || strcmp(s, "0") == 0) { *out = EVL_TIER_SCALAR; return 1; }
  if (strcmp(s, "sse2") == 0   || strcmp(s, "1") == 0) { *out = EVL_TIER_SSE2; return 1; }
  if (strcmp(s, "sse41") == 0  || strcmp(s, "ssse3") == 0 || strcmp(s, "2") == 0) { *out = EVL_TIER_SSE41; return 1; }
  if (strcmp(s, "avx2") == 0   || strcmp(s, "fma") == 0 || strcmp(s, "3") == 0) { *out = EVL_TIER_AVX2_FMA; return 1; }
  if (strcmp(s, "avx512") == 0 || strcmp(s, "vnni") == 0 || strcmp(s, "4") == 0) { *out = EVL_TIER_AVX512BW; return 1; }
  return 0;
}

/* ======================================================================
   INTERLEAVED A/B BENCHMARK (C89 SCALAR vs RAW MACHINE-CODE KERNEL)
   ====================================================================== */
static void bench_tier_row(EvlRoy3Engine *e, EvlKernelTier tier, int exact_f32, int threads,
                           const char *prompt, int gen_tokens, double base_tps, const char *ref_text) {
  EvlThinkResult r;
  double tps;
  int match;
  evl_roy3_configure_silicon(e, tier, 1, exact_f32, threads);
  evl_roy3_reset(e);
  evl_roy3_think(e, prompt, 4, &r); evl_think_result_free(&r);
  evl_roy3_reset(e);
  evl_roy3_think(e, prompt, gen_tokens, &r);
  tps = (r.decode_ms > 0.01) ? ((double)r.steps * 1000.0 / r.decode_ms) : 0.0;
  match = (strcmp(ref_text, r.text) == 0);
  printf("%-32s | %7d | %10.2f | %7.2fx | %s (%lu B)\n",
         exact_f32 && tier == EVL_TIER_SCALAR ? "K0_SCALAR_C89 (f32)" :
         (exact_f32 ? "K3_RAW_AVX2_FMA (exact_f32)" : evl_tier_name(e->kernels.tier)),
         e->num_threads, tps, base_tps > 0.0 ? (tps / base_tps) : 1.0,
         match ? "EXACT" : "DIFF", (unsigned long)e->kernels.hot_code_bytes);
  evl_think_result_free(&r);
}

static int run_benchmark(EvlRoy3Engine *e, const char *prompt, int gen_tokens) {
  EvlThinkResult r_scalar;
  double tps_scalar;

  printf("=== Evelyn Bare-Metal Silicon Chameleon Benchmark ===\n");
  printf("CPU       : %s (%s, ~%d, %d-bit)\n", e->silicon.brand, e->silicon.era_label, e->silicon.est_year, e->silicon.ptr_bits);
  printf("Caches    : L1i=%lu KB, L1d=%lu KB, L2=%lu KB, L3=%lu KB (Pin Budget=%lu KB)\n",
         (unsigned long)(e->silicon.l1i_bytes / 1024), (unsigned long)(e->silicon.l1d_bytes / 1024),
         (unsigned long)(e->silicon.l2_bytes / 1024), (unsigned long)(e->silicon.l3_bytes / 1024),
         (unsigned long)(e->silicon.pin_budget_bytes / 1024));
  printf("ROY3      : D=%d L=%d H=%d kvH=%d HID=%d VOCAB=%u loops=%d | Pinned=%d/%d layers (%lu KB)\n",
         e->h.D, e->h.L, e->h.H, e->h.kv_heads, e->h.HID, e->h.VOCAB, e->h.train_loops,
         e->pinned_layers, e->h.L, (unsigned long)(e->pinned_weight_bytes / 1024));

  evl_roy3_configure_silicon(e, EVL_TIER_SCALAR, 1, 1, 1);
  evl_roy3_reset(e);
  evl_roy3_think(e, prompt, 4, &r_scalar); evl_think_result_free(&r_scalar);
  evl_roy3_reset(e);
  evl_roy3_think(e, prompt, gen_tokens, &r_scalar);
  tps_scalar = (r_scalar.decode_ms > 0.01) ? ((double)r_scalar.steps * 1000.0 / r_scalar.decode_ms) : 0.0;

  printf("\n%-32s | %7s | %10s | %8s | %s\n", "Kernel Era / Tier", "Threads", "Decode t/s", "Speedup", "Parity & Code Size");
  printf("------------------------------------------------------------------------------------\n");
  printf("%-32s | %7d | %10.2f | %7.2fx | baseline\n", "K0_SCALAR_C89 (f32)", 1, tps_scalar, 1.0);
  if (e->silicon.has_sse2)  bench_tier_row(e, EVL_TIER_SSE2, 0, 1, prompt, gen_tokens, tps_scalar, r_scalar.text);
  if (e->silicon.has_sse41) bench_tier_row(e, EVL_TIER_SSE41, 0, 1, prompt, gen_tokens, tps_scalar, r_scalar.text);
  if (e->silicon.has_avx2 && e->silicon.has_fma) {
    bench_tier_row(e, EVL_TIER_AVX2_FMA, 1, 1, prompt, gen_tokens, tps_scalar, r_scalar.text);
    bench_tier_row(e, EVL_TIER_AVX2_FMA, 0, 1, prompt, gen_tokens, tps_scalar, r_scalar.text);
    bench_tier_row(e, EVL_TIER_AVX2_FMA, 0, e->silicon.recommended_threads, prompt, gen_tokens, tps_scalar, r_scalar.text);
  }
  if (e->silicon.has_avx512bw) {
    bench_tier_row(e, EVL_TIER_AVX512BW, 0, 1, prompt, gen_tokens, tps_scalar, r_scalar.text);
    bench_tier_row(e, EVL_TIER_AVX512BW, 0, e->silicon.recommended_threads, prompt, gen_tokens, tps_scalar, r_scalar.text);
  }

  evl_think_result_free(&r_scalar);
  return 0;
}

/* ======================================================================
   LOCALHOST SOVEREIGN DAEMON (127.0.0.1 ONLY, HOST/ORIGIN GUARDED)
   ====================================================================== */
static void send_http_json(evl_sock_t c, int status, const char *status_text, const char *body) {
  char hdr[512];
  size_t blen = strlen(body);
  int hlen = snprintf(hdr, sizeof(hdr),
    "HTTP/1.1 %d %s\r\n"
    "Content-Type: application/json; charset=utf-8\r\n"
    "Content-Length: %lu\r\n"
    "Access-Control-Allow-Origin: *\r\n"
    "Access-Control-Allow-Headers: Content-Type, Authorization\r\n"
    "Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n"
    "Connection: close\r\n\r\n",
    status, status_text, (unsigned long)blen);
  send(c, hdr, hlen, 0);
  if (blen > 0) send(c, body, (int)blen, 0);
}

/* Prevent DNS-rebinding attacks: Host header must be 127.0.0.1 or localhost */
static int check_localhost_host(const char *req) {
  const char *h = strstr(req, "\nHost:");
  if (!h) h = strstr(req, "\nhost:");
  if (!h) return 1;
  h += 6;
  while (*h == ' ' || *h == '\t') h++;
  if (strncmp(h, "127.0.0.1", 9) == 0 || strncmp(h, "localhost", 9) == 0) return 1;
  return 0;
}

static int run_daemon(EvlRoy3Engine *e, int port) {
  evl_sock_t srv;
  struct sockaddr_in addr;
  int opt = 1;

#if defined(_WIN32)
  WSADATA wsa;
  if (WSAStartup(MAKEWORD(2, 2), &wsa) != 0) {
    fprintf(stderr, "WSAStartup failed\n");
    return 1;
  }
#endif

  srv = socket(AF_INET, SOCK_STREAM, 0);
  if (srv == EVL_BAD_SOCK) { fprintf(stderr, "socket() failed\n"); return 1; }
  setsockopt(srv, SOL_SOCKET, SO_REUSEADDR, (const char *)&opt, sizeof(opt));

  memset(&addr, 0, sizeof(addr));
  addr.sin_family = AF_INET;
  addr.sin_port = htons((unsigned short)port);
  addr.sin_addr.s_addr = htonl(0x7F000001U); /* Strictly 127.0.0.1! Never 0.0.0.0 */

  if (bind(srv, (struct sockaddr *)&addr, sizeof(addr)) != 0 || listen(srv, 16) != 0) {
    fprintf(stderr, "Failed to bind 127.0.0.1:%d\n", port);
    sock_close(srv);
    return 1;
  }
  {
#if defined(_WIN32)
    int alen = (int)sizeof(addr);
#else
    socklen_t alen = (socklen_t)sizeof(addr);
#endif
    if (getsockname(srv, (struct sockaddr *)&addr, &alen) == 0) {
      port = (int)ntohs(addr.sin_port);
    }
  }

  printf("EVELYN_METAL_READY http://127.0.0.1:%d tier=%s kernelBytes=%lu threads=%d pinnedLayers=%d/%d maxCtx=%u nominalCtx=%u\n",
         port, evl_tier_name(e->kernels.tier), (unsigned long)e->kernels.hot_code_bytes,
         e->num_threads, e->pinned_layers, e->h.L, e->h.CTX, e->nominal_ctx);
  fflush(stdout);

  for (;;) {
    evl_sock_t cli = accept(srv, NULL, NULL);
    char *req;
    int got = 0, cap = 65536, content_len = 0;
    char *body_ptr = NULL;
    if (cli == EVL_BAD_SOCK) continue;

    req = (char *)malloc((size_t)cap);
    if (!req) { sock_close(cli); continue; }
    for (;;) {
      int n;
      if (got >= cap - 2) {
        int max_http = 16 * 1024 * 1024;
        int next_cap = cap < 1048576 ? (cap * 2) : (cap + 1048576);
        char *grown;
        if (content_len > 0 && content_len + 8192 > next_cap) next_cap = content_len + 8192;
        if (next_cap > max_http) next_cap = max_http;
        if (next_cap <= cap) break;
        grown = (char *)realloc(req, (size_t)next_cap);
        if (!grown) break;
        req = grown;
        cap = next_cap;
      }
      n = recv(cli, req + got, cap - 1 - got, 0);
      if (n <= 0) break;
      got += n;
      req[got] = '\0';
      body_ptr = strstr(req, "\r\n\r\n");
      if (body_ptr) {
        const char *cl = strstr(req, "Content-Length:");
        if (!cl) cl = strstr(req, "content-length:");
        if (cl) content_len = atoi(cl + 15);
        body_ptr += 4;
        if ((int)(got - (int)(body_ptr - req)) >= content_len) break;
      }
    }
    req[got] = '\0';
    body_ptr = strstr(req, "\r\n\r\n");
    if (body_ptr) body_ptr += 4;

    if (strncmp(req, "OPTIONS ", 8) == 0) {
      send_http_json(cli, 200, "OK", "{}");
    } else if (!check_localhost_host(req)) {
      send_http_json(cli, 403, "Forbidden", "{\"error\":\"Forbidden Host header\"}");
    } else if (strncmp(req, "GET /api/health", 15) == 0 || strncmp(req, "GET /api/silicon", 16) == 0) {
      char sjson[2304];
      size_t slen;
      evl_format_silicon_json(&e->silicon, (int)e->kernels.tier, e->kernels.exact_f32,
                              e->kernels.hot_code_bytes, sjson, sizeof(sjson) - 160);
      slen = strlen(sjson);
      if (e->loaded && slen > 2 && sjson[slen - 1] == '}') {
        snprintf(sjson + slen - 1, sizeof(sjson) - (slen - 1),
                 ",\"maxCtx\":%u,\"nominalCtx\":%u,\"kvCap\":%d}",
                 e->h.CTX, e->nominal_ctx, e->kv_cap);
      }
      send_http_json(cli, 200, "OK", sjson);
    } else if (strncmp(req, "GET /v1/models", 14) == 0) {
      send_http_json(cli, 200, "OK",
        "{\"object\":\"list\",\"data\":[{\"id\":\"evelyn-roy3-metal\",\"object\":\"model\",\"owned_by\":\"evelyn\"}]}");
    } else if (strncmp(req, "POST /api/shutdown", 18) == 0) {
      send_http_json(cli, 200, "OK", "{\"ok\":true}");
      free(req);
      sock_close(cli);
      break;
    } else if (strncmp(req, "POST /api/lora", 14) == 0 && body_ptr) {
      char lpath[2048];
      char lerr[256];
      lpath[0] = '\0';
      json_get_str(body_ptr, "loraPath", lpath, sizeof(lpath));
      evl_roy3_detach_tlora(e);
      if (lpath[0] == '\0') {
        send_http_json(cli, 200, "OK", "{\"ok\":true,\"lora\":null}");
      } else if (evl_roy3_attach_tlora_file(e, lpath, lerr, sizeof(lerr)) == 0) {
        send_http_json(cli, 200, "OK", "{\"ok\":true,\"attached\":true}");
      } else {
        char eresp[384];
        snprintf(eresp, sizeof(eresp), "{\"ok\":false,\"error\":\"%s\"}", lerr);
        send_http_json(cli, 400, "Bad Request", eresp);
      }
    } else if (strncmp(req, "POST /api/think", 15) == 0 && body_ptr) {
      size_t body_len = strlen(body_ptr);
      char *prompt_buf = (char *)malloc(body_len + 16U);
      int max_toks = json_get_int(body_ptr, "maxTokens", 64);
      EvlThinkResult r;
      if (prompt_buf) {
        prompt_buf[0] = '\0';
        json_get_str(body_ptr, "prompt", prompt_buf, body_len + 8U);
      }
      evl_roy3_reset(e);
      if (prompt_buf && evl_roy3_think(e, prompt_buf, max_toks, &r) == 0) {
        size_t esc_cap = strlen(r.text) * 6 + 64;
        size_t out_cap = esc_cap + 1536;
        char *esc = (char *)malloc(esc_cap);
        char *resp = (char *)malloc(out_cap);
        double tps = r.decode_ms > 0.01 ? ((double)r.steps * 1000.0 / r.decode_ms) : 0.0;
        int hi, pos_r;
        json_escape(r.text, esc, esc_cap);
        pos_r = snprintf(resp, out_cap,
          "{\"text\":\"%s\",\"steps\":%d,\"promptTokens\":%d,\"minMargin\":%.6f,\"avgMargin\":%.6f,"
          "\"prefillMs\":%.3f,\"decodeMs\":%.3f,\"tokPerSec\":%.2f,\"tier\":\"%s\","
          "\"maxCtx\":%u,\"nominalCtx\":%u,\"kvCap\":%d,\"headsProb\":[",
          esc, r.steps, r.prompt_tokens, r.min_margin, r.avg_margin, r.prefill_ms, r.decode_ms, tps,
          evl_tier_name(e->kernels.tier), e->h.CTX, e->nominal_ctx, e->kv_cap);
        for (hi = 0; hi < r.n_heads && (size_t)pos_r + 24U < out_cap; hi++) {
          pos_r += snprintf(resp + pos_r, out_cap - (size_t)pos_r, "%s%.6f", hi ? "," : "", r.heads_prob[hi]);
        }
        snprintf(resp + pos_r, out_cap - (size_t)pos_r, "]}");
        send_http_json(cli, 200, "OK", resp);
        free(esc);
        free(resp);
        evl_think_result_free(&r);
      } else {
        send_http_json(cli, 500, "Internal Server Error", "{\"error\":\"ROY3 model not loaded\"}");
      }
      free(prompt_buf);
    } else if (strncmp(req, "POST /v1/chat/completions", 25) == 0 && body_ptr) {
      size_t body_len = strlen(body_ptr);
      char *prompt_buf = (char *)malloc(body_len + 16U);
      int max_toks = json_get_int(body_ptr, "max_tokens", 128);
      EvlThinkResult r;
      if (max_toks > (int)e->h.CTX - 4) max_toks = (int)e->h.CTX - 4;
      if (prompt_buf) {
        prompt_buf[0] = '\0';
        if (!json_get_str(body_ptr, "content", prompt_buf, body_len + 8U)) {
          json_get_str(body_ptr, "prompt", prompt_buf, body_len + 8U);
        }
      }
      evl_roy3_reset(e);
      if (prompt_buf && evl_roy3_think(e, prompt_buf, max_toks, &r) == 0) {
        size_t esc_cap = strlen(r.text) * 6 + 64;
        size_t out_cap = esc_cap + 1024;
        char *esc = (char *)malloc(esc_cap);
        char *resp = (char *)malloc(out_cap);
        double tps = r.decode_ms > 0.01 ? ((double)r.steps * 1000.0 / r.decode_ms) : 0.0;
        json_escape(r.text, esc, esc_cap);
        snprintf(resp, out_cap,
          "{\"id\":\"chatcmpl-roy3metal\",\"object\":\"chat.completion\",\"model\":\"evelyn-roy3-metal\","
          "\"choices\":[{\"index\":0,\"message\":{\"role\":\"assistant\",\"content\":\"%s\"},\"finish_reason\":\"stop\"}],"
          "\"usage\":{\"prompt_tokens\":%d,\"completion_tokens\":%d,\"total_tokens\":%d},"
          "\"x_evelyn_metal\":{\"tier\":\"%s\",\"kernelBytes\":%lu,\"prefillMs\":%.3f,\"decodeMs\":%.3f,\"tokPerSec\":%.2f}}",
          esc, r.prompt_tokens, r.steps, r.prompt_tokens + r.steps,
          evl_tier_name(e->kernels.tier), (unsigned long)e->kernels.hot_code_bytes,
          r.prefill_ms, r.decode_ms, tps);
        send_http_json(cli, 200, "OK", resp);
        free(esc);
        free(resp);
        evl_think_result_free(&r);
      } else {
        send_http_json(cli, 500, "Error", "{\"error\":\"think failed\"}");
      }
      free(prompt_buf);
    } else {
      send_http_json(cli, 404, "Not Found", "{\"error\":\"not found\"}");
    }

    free(req);
    sock_close(cli);
  }

  sock_close(srv);
#if defined(_WIN32)
  WSACleanup();
#endif
  return 0;
}

/* ======================================================================
   CLI ENTRYPOINT
   ====================================================================== */
int main(int argc, char **argv) {
  EvlRoy3Engine eng;
  const char *model_path = NULL;
  const char *vocab_path = NULL;
  const char *lora_path  = NULL;
  const char *prompt     = NULL;
  const char *step_prompt = NULL;
  EvlKernelTier tier_ov  = EVL_TIER_SCALAR;
  int has_tier_ov = 0, exact_f32 = 0, threads = 0, syntax_guard = 0;
  int show_silicon = 0, dump_hex = 0, do_bench = 0, json_out = 0;
  int serve_port = -1, max_tokens = 48, max_ctx_ov = 0;
  int i;
  char err[256];

  for (i = 1; i < argc; i++) {
    const char *a = argv[i];
    if (strcmp(a, "--silicon") == 0) show_silicon = 1;
    else if (strcmp(a, "--dump-hex") == 0) dump_hex = 1;
    else if (strcmp(a, "--bench") == 0) do_bench = 1;
    else if (strcmp(a, "--json") == 0) json_out = 1;
    else if (strcmp(a, "--exact-f32") == 0) exact_f32 = 1;
    else if (strcmp(a, "--q15") == 0) exact_f32 = 0;
    else if (strcmp(a, "--syntax-guard") == 0) syntax_guard = 1;
    else if (strcmp(a, "--tier") == 0 && i + 1 < argc) {
      if (!parse_tier_arg(argv[++i], &tier_ov)) {
        fprintf(stderr, "Unknown --tier %s\n", argv[i]);
        return 1;
      }
      has_tier_ov = 1;
    } else if (strcmp(a, "--threads") == 0 && i + 1 < argc) threads = atoi(argv[++i]);
    else if (strcmp(a, "--max-tokens") == 0 && i + 1 < argc) max_tokens = atoi(argv[++i]);
    else if (strcmp(a, "--max-ctx") == 0 && i + 1 < argc) max_ctx_ov = atoi(argv[++i]);
    else if (strcmp(a, "--model") == 0 && i + 1 < argc) model_path = argv[++i];
    else if (strcmp(a, "--vocab") == 0 && i + 1 < argc) vocab_path = argv[++i];
    else if (strcmp(a, "--lora") == 0 && i + 1 < argc) lora_path = argv[++i];
    else if (strcmp(a, "--prompt") == 0 && i + 1 < argc) prompt = argv[++i];
    else if (strcmp(a, "--step-logits") == 0 && i + 1 < argc) step_prompt = argv[++i];
    else if (strcmp(a, "--serve") == 0) {
      serve_port = 8089;
      if (i + 1 < argc && argv[i + 1][0] != '-') {
        const char *sp = argv[++i];
        const char *colon = strchr(sp, ':');
        serve_port = atoi(colon ? (colon + 1) : sp);
      }
    } else if (a[0] != '-' && !model_path) {
      model_path = a;
    } else {
      fprintf(stderr, "Usage: evelyn_metal [model.roy3] [--vocab vocab.json] [--lora cart.tlora] "
                      "[--silicon] [--dump-hex] [--tier scalar|sse2|sse41|avx2|avx512] [--exact-f32] "
                      "[--threads N] [--max-ctx N] [--prompt TEXT] [--max-tokens N] [--json] [--bench] [--serve 8089]\n");
      return 1;
    }
  }

  evl_roy3_init(&eng);
  if (!evl_roy3_configure_silicon(&eng, tier_ov, has_tier_ov, exact_f32, threads)) {
    fprintf(stderr, "Failed to initialize machine-code kernel canary\n");
    evl_roy3_free(&eng);
    return 1;
  }

  if (show_silicon && !model_path) {
    char sjson[2048];
    evl_format_silicon_json(&eng.silicon, (int)eng.kernels.tier, eng.kernels.exact_f32,
                            eng.kernels.hot_code_bytes, sjson, sizeof(sjson));
    printf("%s\n", sjson);
    if (dump_hex) {
      char hex[8192];
      evl_jit_dump_hex(&eng.kernels, hex, sizeof(hex));
      printf("%s\n", hex);
    }
    evl_roy3_free(&eng);
    return 0;
  }

  if (dump_hex && !model_path) {
    char hex[8192];
    evl_jit_dump_hex(&eng.kernels, hex, sizeof(hex));
    printf("%s\n", hex);
    evl_roy3_free(&eng);
    return 0;
  }

  if (!model_path) {
    char sjson[2048];
    evl_format_silicon_json(&eng.silicon, (int)eng.kernels.tier, eng.kernels.exact_f32,
                            eng.kernels.hot_code_bytes, sjson, sizeof(sjson));
    printf("%s\n", sjson);
    evl_roy3_free(&eng);
    return 0;
  }

  if (evl_roy3_load_file(&eng, model_path, err, sizeof(err)) != 0) {
    fprintf(stderr, "ROY3 error: %s\n", err);
    evl_roy3_free(&eng);
    return 2;
  }
  eng.syntax_guard_enabled = syntax_guard;
  if (max_ctx_ov > 0 && eng.h.use_rope) {
    if (max_ctx_ov > 1048576) max_ctx_ov = 1048576;
    if (max_ctx_ov < 16) max_ctx_ov = 16;
    eng.h.CTX = (unsigned int)max_ctx_ov;
  }
  if (vocab_path && evl_subword_load_file(&eng.vocab, vocab_path, err, sizeof(err)) < 0) {
    fprintf(stderr, "Vocab error: %s\n", err);
    evl_roy3_free(&eng);
    return 2;
  }
  if (lora_path && evl_roy3_attach_tlora_file(&eng, lora_path, err, sizeof(err)) != 0) {
    fprintf(stderr, "TLORA error: %s\n", err);
    evl_roy3_free(&eng);
    return 2;
  }

  if (step_prompt) {
    size_t sp_cap = strlen(step_prompt) + 16U;
    int *ptoks = (int *)malloc(sp_cap * sizeof(int));
    int n_ptoks = ptoks ? evl_roy3_encode(&eng, step_prompt, ptoks, (int)sp_cap - 1) : 0;
    int p = 0, k, lim;
    evl_roy3_reset(&eng);
    for (k = 0; k < n_ptoks && p < (int)eng.h.CTX - 2; k++, p++) evl_roy3_step(&eng, ptoks[k], p, 0);
    evl_roy3_step(&eng, 1, p++, 1);
    lim = (int)eng.h.VOCAB < 64 ? (int)eng.h.VOCAB : 64;
    printf("{\"tier\":\"%s\",\"precision\":\"%s\",\"vocab\":%u,\"maxCtx\":%u,\"nominalCtx\":%u,\"kvCap\":%d,\"logits64\":[",
           evl_tier_name(eng.kernels.tier), eng.kernels.exact_f32 ? "exact_f32" : "q15_int16",
           eng.h.VOCAB, eng.h.CTX, eng.nominal_ctx, eng.kv_cap);
    for (k = 0; k < lim; k++) printf("%s%.7f", k ? "," : "", eng.score[k]);
    printf("],\"headsRaw\":[");
    for (k = 0; k < eng.h.n_heads; k++) printf("%s%.7f", k ? "," : "", eng.head_out[k]);
    printf("]}\n");
    free(ptoks);
    evl_roy3_free(&eng);
    return 0;
  }

  if (do_bench) {
    int rc = run_benchmark(&eng, prompt ? prompt : "function add(a, b) {", max_tokens);
    evl_roy3_free(&eng);
    return rc;
  }

  if (serve_port >= 0) {
    int rc = run_daemon(&eng, serve_port);
    evl_roy3_free(&eng);
    return rc;
  }

  if (prompt) {
    EvlThinkResult r;
    evl_roy3_reset(&eng);
    if (evl_roy3_think(&eng, prompt, max_tokens, &r) != 0) {
      evl_roy3_free(&eng);
      return 1;
    }
    if (json_out) {
      size_t esc_cap = strlen(r.text) * 6 + 64;
      char *esc = (char *)malloc(esc_cap);
      double tps = r.decode_ms > 0.01 ? ((double)r.steps * 1000.0 / r.decode_ms) : 0.0;
      int h;
      json_escape(r.text, esc, esc_cap);
      printf("{\"text\":\"%s\",\"steps\":%d,\"promptTokens\":%d,\"minMargin\":%.6f,\"avgMargin\":%.6f,"
             "\"prefillMs\":%.3f,\"decodeMs\":%.3f,\"tokPerSec\":%.2f,"
             "\"tier\":\"%s\",\"precision\":\"%s\",\"kernelBytes\":%lu,\"pinnedLayers\":%d,"
             "\"maxCtx\":%u,\"nominalCtx\":%u,\"kvCap\":%d,\"headsProb\":[",
             esc, r.steps, r.prompt_tokens, r.min_margin, r.avg_margin, r.prefill_ms, r.decode_ms, tps,
             evl_tier_name(eng.kernels.tier), eng.kernels.exact_f32 ? "exact_f32" : "q15_int16",
             (unsigned long)eng.kernels.hot_code_bytes, eng.pinned_layers,
             eng.h.CTX, eng.nominal_ctx, eng.kv_cap);
      for (h = 0; h < r.n_heads; h++) printf("%s%.6f", h ? "," : "", r.heads_prob[h]);
      printf("]}\n");
      free(esc);
    } else {
      printf("%s\n", r.text);
    }
    evl_think_result_free(&r);
    evl_roy3_free(&eng);
    return 0;
  }

  /* Offline Retro E-Waste Interactive Terminal */
  printf("Evelyn Sovereign Bare-Metal ROY3 [%s | %s | %lu B kernel | %d threads]\n",
         eng.silicon.brand, evl_tier_name(eng.kernels.tier),
         (unsigned long)eng.kernels.hot_code_bytes, eng.num_threads);
  printf("Type a prompt, or /quit to exit.\n");
  {
    char line[2048];
    while (printf("> "), fflush(stdout), fgets(line, sizeof(line), stdin)) {
      size_t ln = strlen(line);
      EvlThinkResult r;
      while (ln > 0 && (line[ln - 1] == '\n' || line[ln - 1] == '\r')) line[--ln] = '\0';
      if (strcmp(line, "/quit") == 0 || strcmp(line, "exit") == 0) break;
      if (ln == 0) continue;
      evl_roy3_reset(&eng);
      if (evl_roy3_think(&eng, line, max_tokens, &r) == 0) {
        double tps = r.decode_ms > 0.01 ? ((double)r.steps * 1000.0 / r.decode_ms) : 0.0;
        printf("%s\n  [%d toks, %.1f tok/s, %s]\n", r.text, r.steps, tps, evl_tier_name(eng.kernels.tier));
        evl_think_result_free(&r);
      }
    }
  }

  evl_roy3_free(&eng);
  return 0;
}
