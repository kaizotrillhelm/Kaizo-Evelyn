/* --- START OF FILE c/evelyn_roy3_ext.h --- */
#ifndef EVELYN_ROY3_EXT_H
#define EVELYN_ROY3_EXT_H

#include "evelyn_roy3.h"

/* Runtime inference pass override (1..16) + Banach contraction scale table */
int evl_roy3_set_inference_loops(EvlRoy3Engine *e, int max_passes, int scale_mode_ov, float gamma_ov);

/* Parse & apply TLRA v2 trailing JSON loopControl deltas (g1, g2, gf, inferenceLoops, banachGamma) */
int evl_roy3_apply_tlora_v2_trailer(EvlRoy3Engine *e, const unsigned char *buf, size_t off, size_t len);

/* Sign-Symmetry Mirror-Folded 3-Trit Ternary LUT Table (14 entries -> fits in ONE 16-byte XMM register!)
   Each packed byte encodes 3 trits (t0, t1, t2) in {-1, 0, +1}:
     c = 9*t0 + 3*t1 + t2 in [-13..+13]
     low 4 bits = |c| in [0..13] (direct PSHUFB / VPSHUFB lane index!)
     bit 7 (0x80) = 1 if c < 0 else 0 (direct PSIGNB / VPSIGNB sign flip!) */
typedef struct {
  int rows;
  int cols;
  int groups;           /* ceil(cols / 3) */
  size_t group_stride;  /* (groups + 31) & ~31 for 256-bit aligned SIMD loads */
  unsigned char *packed;/* [rows * group_stride] */
  float *row_scales;    /* [rows] */
} EvlMirrorTernaryTable;

int  evl_mirror_ternary_pack(const EvlRoy3Table *src, EvlMirrorTernaryTable *dst);
void evl_mirror_ternary_free(EvlMirrorTernaryTable *t);
void evl_mirror_ternary_matvec(const EvlMirrorTernaryTable *t, const float *x, float *y, const EvlSiliconInfo *si);

#endif
/* --- END OF FILE c/evelyn_roy3_ext.h --- */
