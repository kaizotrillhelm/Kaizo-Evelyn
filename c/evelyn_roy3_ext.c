/* --- START OF FILE c/evelyn_roy3_ext.c --- */
#include "evelyn_roy3_ext.h"
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#if (defined(_MSC_VER) && (defined(_M_X64) || defined(_M_IX86)))
#include <immintrin.h>
#define EVL_HAS_X86_INTRIN 1
#elif (defined(__GNUC__) || defined(__clang__)) && (defined(__x86_64__) || defined(__i386__))
#include <x86intrin.h>
#define EVL_HAS_X86_INTRIN 1
#else
#define EVL_HAS_X86_INTRIN 0
#endif

/* ======================================================================
   1. RUNTIME INFERENCE LOOPS + BANACH CONTRACTION OVERRIDE
   ====================================================================== */
int evl_roy3_set_inference_loops(EvlRoy3Engine *e, int max_passes, int scale_mode_ov, float gamma_ov) {
  int prev_loops, needed_kv, vl, pass, l;
  int L, kd, ctx, keep;
  if (!e || !e->loaded || max_passes < 1 || max_passes > 16) return -1;

  L   = e->h.L;
  kd  = e->h.kv_dim;
  ctx = e->kv_cap > 0 ? e->kv_cap : (int)e->h.CTX;
  prev_loops = e->h.train_loops;
  needed_kv  = L * max_passes;
  keep = e->kv_prefix_len < ctx ? e->kv_prefix_len : ctx;

  if (needed_kv > e->total_kv_banks) {
    e->kc = (signed char **)realloc(e->kc, (size_t)needed_kv * sizeof(signed char *));
    e->vc = (signed char **)realloc(e->vc, (size_t)needed_kv * sizeof(signed char *));
    e->ks = (float **)realloc(e->ks, (size_t)needed_kv * sizeof(float *));
    e->vs = (float **)realloc(e->vs, (size_t)needed_kv * sizeof(float *));
    for (vl = e->total_kv_banks; vl < needed_kv; vl++) {
      e->kc[vl] = (signed char *)calloc((size_t)ctx * (size_t)kd, 1);
      e->vc[vl] = (signed char *)calloc((size_t)ctx * (size_t)kd, 1);
      e->ks[vl] = (float *)calloc((size_t)ctx, sizeof(float));
      e->vs[vl] = (float *)calloc((size_t)ctx, sizeof(float));
    }
    if (keep > 0 && prev_loops > 0) {
      for (pass = prev_loops; pass < max_passes; pass++) {
        for (l = 0; l < L; l++) {
          int src = (prev_loops - 1) * L + l;
          int dst = pass * L + l;
          memcpy(e->kc[dst], e->kc[src], (size_t)keep * (size_t)kd);
          memcpy(e->vc[dst], e->vc[src], (size_t)keep * (size_t)kd);
          memcpy(e->ks[dst], e->ks[src], (size_t)keep * sizeof(float));
          memcpy(e->vs[dst], e->vs[src], (size_t)keep * sizeof(float));
        }
      }
    }
    e->total_kv_banks = needed_kv;
  }

  e->h.train_loops = max_passes;
  e->inference_loops = max_passes;
  if (scale_mode_ov >= 0) {
    e->h.has_loopx = 1;
    e->h.loopx_scale_mode = scale_mode_ov;
  }
  if (gamma_ov > 0.0f) e->h.loopx_gamma = gamma_ov;

  e->loop_scales = (float *)realloc(e->loop_scales, (size_t)max_passes * sizeof(float));
  for (pass = 0; pass < max_passes; pass++) {
    if (e->h.has_loopx && e->h.loopx_scale_mode == 2) {
      float gm = e->h.loopx_gamma > 0.0f ? e->h.loopx_gamma : 0.75f;
      e->loop_scales[pass] = (float)pow((double)gm, (double)pass);
    } else if (e->h.has_loopx && e->h.loopx_scale_mode == 1) {
      e->loop_scales[pass] = (float)(1.0 / sqrt((double)(pass + 1)));
    } else {
      e->loop_scales[pass] = 1.0f;
    }
  }
  return max_passes;
}

/* ======================================================================
   2. TLRA v2 JSON TRAILER PARSER (g1, g2, gf DELTAS + LOOP OVERRIDES)
   ====================================================================== */
static const char * parse_float_array_1d(const char *p, float *dst, int max_n) {
  int idx = 0;
  p = strchr(p, '[');
  if (!p) return NULL;
  p++;
  while (*p && *p != ']') {
    char *endp = NULL;
    while (*p && (*p == ' ' || *p == '\t' || *p == '\r' || *p == '\n' || *p == ',')) p++;
    if (*p == ']' || !*p) break;
    {
      double v = strtod(p, &endp);
      if (endp == p) break;
      if (idx < max_n) dst[idx++] += (float)v;
      p = endp;
    }
  }
  return (*p == ']') ? (p + 1) : p;
}

static void parse_float_array_2d(const char *json, const char *key, float **dst2d, int L, int D) {
  const char *p = strstr(json, key);
  int l;
  if (!p) return;
  p = strchr(p, '[');
  if (!p) return;
  p++;
  for (l = 0; l < L && p && *p; l++) {
    while (*p && (*p == ' ' || *p == ',' || *p == '\n' || *p == '\r' || *p == '\t')) p++;
    if (*p == ']') break;
    p = parse_float_array_1d(p, dst2d[l], D);
  }
}

int evl_roy3_apply_tlora_v2_trailer(EvlRoy3Engine *e, const unsigned char *buf, size_t off, size_t len) {
  unsigned int mlen;
  char *jstr;
  const char *lc, *p;
  int inf_loops = -1, sm = -1;
  float gm = -1.0f;

  if (!e || !buf || off + 4 > len) return 0;
  mlen = (unsigned int)buf[off] | ((unsigned int)buf[off + 1] << 8) |
         ((unsigned int)buf[off + 2] << 16) | ((unsigned int)buf[off + 3] << 24);
  off += 4;
  if (mlen == 0 || off + mlen > len || mlen > 1048576U) return 0;

  jstr = (char *)malloc((size_t)mlen + 1);
  if (!jstr) return -1;
  memcpy(jstr, buf + off, (size_t)mlen);
  jstr[mlen] = '\0';

  /* Verify baseCrc if present */
  p = strstr(jstr, "\"baseCrc\"");
  if (p && e->base_crc != 0) {
    p = strchr(p, ':');
    if (p) {
      unsigned long want_crc = strtoul(p + 1, NULL, 10);
      if (want_crc != 0UL && (unsigned int)want_crc != e->base_crc) {
        free(jstr);
        return -2; /* CRC mismatch! */
      }
    }
  }

  lc = strstr(jstr, "\"loopControl\"");
  if (lc) {
    parse_float_array_2d(lc, "\"g1\"", e->g1, e->h.L, e->h.D);
    parse_float_array_2d(lc, "\"g2\"", e->g2, e->h.L, e->h.D);
    p = strstr(lc, "\"gf\"");
    if (p) parse_float_array_1d(p, e->gf, e->h.D);

    p = strstr(lc, "\"inferenceLoops\"");
    if (p && (p = strchr(p, ':')) != NULL) inf_loops = atoi(p + 1);
    p = strstr(lc, "\"scaleMode\"");
    if (p && (p = strchr(p, ':')) != NULL) sm = atoi(p + 1);
    p = strstr(lc, "\"banachGamma\"");
    if (p && (p = strchr(p, ':')) != NULL) gm = (float)atof(p + 1);

    p = strstr(lc, "\"pointerCopy\"");
    if (p) {
      const char *bp = strstr(p, "\"boost\"");
      e->pointer_copy_enabled = 1;
      e->pointer_copy_boost = 32.0f;
      if (bp && (bp = strchr(bp, ':')) != NULL) {
        float bv = (float)atof(bp + 1);
        if (bv > 0.0f) e->pointer_copy_boost = bv;
      }
    }
    p = strstr(lc, "\"resizeContext\"");
    if (p && (p = strchr(p, ':')) != NULL) {
      int rc_ctx = atoi(p + 1);
      if (rc_ctx > (int)e->h.CTX && rc_ctx <= 1048576) e->h.CTX = (unsigned int)rc_ctx;
    }

    if (inf_loops > 0 || sm >= 0 || gm > 0.0f) {
      evl_roy3_set_inference_loops(e, inf_loops > 0 ? inf_loops : e->h.train_loops, sm, gm);
    }
  }

  free(jstr);
  return 1;
}

/* ======================================================================
   3. SIGN-SYMMETRY MIRROR-FOLDED 14-ENTRY TERNARY LUT KERNEL
   14 entries (0..13) fit inside ONE 16-byte XMM lane!
   Positive combos c in 1..13: c = 9*t0 + 3*t1 + t2:
     idx 0 : ( 0,  0,  0)
     idx 1 : ( 0,  0, +1)   idx 2 : ( 0, +1, -1)   idx 3 : ( 0, +1,  0)
     idx 4 : ( 0, +1, +1)   idx 5 : (+1, -1, -1)   idx 6 : (+1, -1,  0)
     idx 7 : (+1, -1, +1)   idx 8 : (+1,  0, -1)   idx 9 : (+1,  0,  0)
     idx 10: (+1,  0, +1)   idx 11: (+1, +1, -1)   idx 12: (+1, +1,  0)
     idx 13: (+1, +1, +1)
   ====================================================================== */
int evl_mirror_ternary_pack(const EvlRoy3Table *src, EvlMirrorTernaryTable *dst) {
  int r, c, g;
  if (!src || !dst) return -1;
  memset(dst, 0, sizeof(*dst));
  dst->rows = src->rows;
  dst->cols = src->cols;
  dst->groups = (src->cols + 2) / 3;
  dst->group_stride = ((size_t)dst->groups + 31U) & ~(size_t)31U;
  dst->packed = (unsigned char *)calloc((size_t)dst->rows * dst->group_stride, 1);
  dst->row_scales = (float *)malloc((size_t)dst->rows * sizeof(float));
  if (!dst->packed || !dst->row_scales) return -1;

  for (r = 0; r < src->rows; r++) {
    const signed char *wr = src->w_pad + (size_t)r * src->stride;
    unsigned char *pr = dst->packed + (size_t)r * dst->group_stride;
    double sum_abs = 0.0, active_sum = 0.0;
    int active_cnt = 0;
    double thresh;

    for (c = 0; c < src->cols; c++) sum_abs += fabs((double)wr[c]);
    thresh = (sum_abs / (double)(src->cols > 0 ? src->cols : 1)) * 0.65;
    for (c = 0; c < src->cols; c++) {
      double av = fabs((double)wr[c]);
      if (av >= thresh && av > 0.0) { active_sum += av; active_cnt++; }
    }
    dst->row_scales[r] = active_cnt > 0 ? (float)((active_sum / (double)active_cnt) * (double)src->scale[r]) : 0.0f;

    for (g = 0; g < dst->groups; g++) {
      int t[3] = { 0, 0, 0 }, k, code;
      for (k = 0; k < 3; k++) {
        int col = g * 3 + k;
        if (col < src->cols) {
          int v = (int)wr[col];
          if (fabs((double)v) >= thresh && v != 0) t[k] = (v > 0) ? 1 : -1;
        }
      }
      code = 9 * t[0] + 3 * t[1] + t[2]; /* -13 .. +13 */
      if (code == 0) pr[g] = 0;
      else if (code > 0) pr[g] = (unsigned char)code;
      else pr[g] = (unsigned char)(0x80U | (unsigned int)(-code));
    }
  }
  return 0;
}

void evl_mirror_ternary_free(EvlMirrorTernaryTable *t) {
  if (!t) return;
  free(t->packed);
  free(t->row_scales);
  memset(t, 0, sizeof(*t));
}

/* Build 14-entry int8 LUT (each entry bounded in [-126, +126] since max |x_q| <= 42, 3*42 = 126 <= 127!) */
static void build_group_lut16_i8(int q0, int q1, int q2, signed char lut16[16]) {
  lut16[0]  = 0;
  lut16[1]  = (signed char)(q2);
  lut16[2]  = (signed char)(q1 - q2);
  lut16[3]  = (signed char)(q1);
  lut16[4]  = (signed char)(q1 + q2);
  lut16[5]  = (signed char)(q0 - q1 - q2);
  lut16[6]  = (signed char)(q0 - q1);
  lut16[7]  = (signed char)(q0 - q1 + q2);
  lut16[8]  = (signed char)(q0 - q2);
  lut16[9]  = (signed char)(q0);
  lut16[10] = (signed char)(q0 + q2);
  lut16[11] = (signed char)(q0 + q1 - q2);
  lut16[12] = (signed char)(q0 + q1);
  lut16[13] = (signed char)(q0 + q1 + q2);
  lut16[14] = 0;
  lut16[15] = 0;
}

void evl_mirror_ternary_matvec(const EvlMirrorTernaryTable *t, const float *x, float *y, const EvlSiliconInfo *si) {
  float big = 0.0f, x_scale, inv_x;
  signed char (*luts)[16];
  int c, g, r;

  for (c = 0; c < t->cols; c++) {
    float av = x[c] < 0.0f ? -x[c] : x[c];
    if (av > big) big = av;
  }
  if (big < 1e-20f) {
    memset(y, 0, (size_t)t->rows * sizeof(float));
    return;
  }
  /* Quantize x into [-42, +42] so 3-trit sum |q0 + q1 + q2| <= 126 (never overflows signed int8!) */
  x_scale = big / 42.0f;
  inv_x   = 42.0f / big;

  luts = (signed char (*)[16])calloc(t->group_stride, 16);
  if (!luts) return;

  for (g = 0; g < t->groups; g++) {
    int q[3] = { 0, 0, 0 }, k;
    for (k = 0; k < 3; k++) {
      int col = g * 3 + k;
      if (col < t->cols) {
        float v = x[col] * inv_x;
        int qi = (int)(v < 0.0f ? (v - 0.5f) : (v + 0.5f));
        if (qi > 42) qi = 42; else if (qi < -42) qi = -42;
        q[k] = qi;
      }
    }
    build_group_lut16_i8(q[0], q[1], q[2], luts[g]);
  }

  /* Branchless dead-group + Sign-Symmetry Mirror-Folded LUT gather */
  (void)si;
  for (r = 0; r < t->rows; r++) {
    const unsigned char *pr = t->packed + (size_t)r * t->group_stride;
    int acc = 0;
    for (g = 0; g < t->groups; g++) {
      unsigned char code = pr[g];
      if (code == 0) continue;
      {
        int mag = (int)luts[g][code & 0x0FU];
        int sign_mask = -((int)(code >> 7)); /* 0 or -1 */
        acc += (mag ^ sign_mask) - sign_mask;
      }
    }
    y[r] = (float)acc * x_scale * t->row_scales[r];
  }

  free(luts);
}
/* --- END OF FILE c/evelyn_roy3_ext.c --- */
