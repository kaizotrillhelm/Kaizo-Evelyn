/* evelyn_roy3.h - Sovereign Bare-Metal ROY3 + TLRA + KV31 Engine (C + Raw Machine-Code Dispatch).
   100% format parity with js/evelyn_roy3.js and js/evelyn_subword.js.
   Exclusively ROY3 (.roy3 + .tlora + KV31); zero .tny3 support. */
#ifndef EVELYN_ROY3_H
#define EVELYN_ROY3_H

#include "evelyn_cpuid.h"
#include "evelyn_x86_jit.h"
#include <stddef.h>

#define EVL_ROY3_HEADER_BYTES 24
#define EVL_FLAG_ROPE     1
#define EVL_FLAG_HEADS    2
#define EVL_FLAG_LOOP     4
#define EVL_FLAG_MOE      8
#define EVL_FLAG_LOOPX    16
#define EVL_FLAG_GQA      32
#define EVL_FLAG_RELU2    64
#define EVL_FLAG_ENGRAM   128
#define EVL_FLAG_ROPEBASE 0x8000

typedef struct {
  unsigned int VOCAB;
  unsigned int CTX;
  int D, L, H, HD, HID;
  int use_rope;
  int has_heads;
  int n_heads;
  int train_loops;
  int has_moe, moe_experts, moe_topk, moe_exp_hid, moe_first;
  int has_loopx, loopx_from, loopx_to, loopx_scale_mode;
  float loopx_gamma;
  int has_gqa, kv_heads, kv_dim;
  int has_relu2, relu2_mode;
  int has_engram, eg_ngram, eg_slots, eg_dim;
  int has_rope_base;
  float rope_base;
  size_t header_bytes;
  size_t expected_file_bytes;
} EvlRoy3Header;

/* Side-branch TLORA adapter attached to a single matrix: y += scale * B(A * x) */
typedef struct {
  int rank;
  int rows;
  int cols;
  float scale;
  float *A; /* [rank * cols] */
  float *B; /* [rows * rank] */
} EvlLoraBranch;

/* 64-byte cache-line-aligned int8 weight slab */
typedef struct {
  int rows;
  int cols;
  size_t stride;       /* (cols + 63) & ~63 */
  signed char *w_pad;  /* 64-byte aligned [rows * stride], zero-padded tail */
  void *w_raw_alloc;
  float *scale;        /* [rows] */
  int is_pinned;       /* 1 = fits in L3/L2 pin_budget (PREFETCHT0), 0 = DRAM-streamed (PREFETCHNTA) */
  EvlLoraBranch *lora;
} EvlRoy3Table;

typedef struct {
  EvlRoy3Table router;
  float *bias;
  EvlRoy3Table *f1; /* [moe_experts] */
  EvlRoy3Table *f2; /* [moe_experts] */
} EvlRoy3MoeLayer;

/* CodeSubwordTokenizer compatible greedy longest-match subword table */
typedef struct {
  int loaded;
  int count;
  char **tokens;      /* id -> UTF-8/byte string */
  int *lengths;       /* id -> byte length */
} EvlSubwordVocab;

struct EvlWorkerPool;

typedef struct {
  int loaded;
  EvlRoy3Header h;
  unsigned int nominal_ctx;
  int kv_cap;
  int kv_high_water;
  unsigned int base_crc;

  EvlSiliconInfo silicon;
  EvlMetalKernels kernels;
  int num_threads;
  struct EvlWorkerPool *pool;

  size_t total_weight_bytes;
  size_t pinned_weight_bytes;
  int pinned_layers;

  EvlRoy3Table emb;
  EvlRoy3Table pos;
  int has_pos;

  float **g1;
  float **g2;
  float **orig_g1;
  float **orig_g2;
  EvlRoy3Table *wq;
  EvlRoy3Table *wk;
  EvlRoy3Table *wv;
  EvlRoy3Table *wo;
  EvlRoy3Table *f1;
  EvlRoy3Table *f2;
  EvlRoy3MoeLayer *moe_layers;
  float *gf;
  float *orig_gf;
  int orig_train_loops;
  int orig_has_loopx;
  int orig_loopx_scale_mode;
  float orig_loopx_gamma;
  int pointer_copy_enabled;
  float pointer_copy_boost;
  int syntax_guard_enabled;

  EvlRoy3Table head_w;
  float *head_b;
  float *head_out;

  float *eg_vecs; /* [eg_slots * eg_dim] */

  float *loop_scales;
  int inference_loops;
  int total_kv_banks;
  signed char **kc;
  signed char **vc;
  float **ks;
  float **vs;
  int kv_prefix_len;
  int prev_tok;
  int last_tok;

  float *rope_cos;
  float *rope_sin;

  /* Aligned scratch buffers */
  float *bx, *bh, *bq, *bt, *ba, *bm, *bs, *score;
  float *x_pad_f32;
  short *x_q15;
  float *x_bscales;
  float *lora_ax;
  float *b_route, *bm_e, *bt_e;
  int *nz_idx;
  float *nz_val;

  EvlSubwordVocab vocab;
} EvlRoy3Engine;

typedef struct {
  char *text;
  int steps;
  float min_margin;
  float avg_margin;
  int n_heads;
  float heads_raw[32];
  float heads_prob[32];
  double prefill_ms;
  double decode_ms;
  int prompt_tokens;
} EvlThinkResult;

unsigned int evl_crc32_bytes(const unsigned char *buf, size_t len);
int  evl_parse_roy3_header(const unsigned char *buf, size_t len, EvlRoy3Header *out, char *err, size_t err_cap);

int  evl_subword_load_json(EvlSubwordVocab *v, const char *json_text, char *err, size_t err_cap);
int  evl_subword_load_file(EvlSubwordVocab *v, const char *path, char *err, size_t err_cap);
void evl_subword_free(EvlSubwordVocab *v);
int  evl_roy3_encode(const EvlRoy3Engine *e, const char *text, int *out_ids, int max_ids);
void evl_roy3_decode(const EvlRoy3Engine *e, const int *ids, int n_ids, char *out_text, size_t out_cap);

void evl_roy3_init(EvlRoy3Engine *e);
void evl_roy3_free(EvlRoy3Engine *e);
int  evl_roy3_configure_silicon(EvlRoy3Engine *e, EvlKernelTier tier_override, int use_tier_override, int exact_f32, int threads);
int  evl_roy3_load_buffer(EvlRoy3Engine *e, const unsigned char *buf, size_t len, char *err, size_t err_cap);
int  evl_roy3_load_file(EvlRoy3Engine *e, const char *path, char *err, size_t err_cap);

int  evl_roy3_attach_tlora_buffer(EvlRoy3Engine *e, const unsigned char *buf, size_t len, char *err, size_t err_cap);
int  evl_roy3_attach_tlora_file(EvlRoy3Engine *e, const char *path, char *err, size_t err_cap);
void evl_roy3_detach_tlora(EvlRoy3Engine *e);

void evl_roy3_reset(EvlRoy3Engine *e);
int  evl_roy3_ensure_cap(EvlRoy3Engine *e, int need_len);
unsigned int evl_roy3_probe_hw_max_ctx(const EvlRoy3Header *h);
void evl_roy3_step(EvlRoy3Engine *e, int tok, int p, int need_logits);
int  evl_roy3_think(EvlRoy3Engine *e, const char *prompt, int max_new_tokens, EvlThinkResult *res);
void evl_think_result_free(EvlThinkResult *res);

size_t evl_roy3_export_kv31(const EvlRoy3Engine *e, int seq_len, unsigned char **out_buf);
int    evl_roy3_import_kv31(EvlRoy3Engine *e, const unsigned char *buf, size_t len, char *err, size_t err_cap);

#endif
