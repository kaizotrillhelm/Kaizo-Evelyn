/* c/evelyn_metal_test.c
 * Bare-Metal C89 + Raw x86 Machine-Code + Banach ROY3 + Mirror-Folded Ternary Test Suite
 * Compile (MSVC):
 *   cl /O2 /fp:precise /Fe:out\evelyn_metal_test.exe evelyn_metal_test.c evelyn_roy3.c evelyn_roy3_ext.c evelyn_cpuid.c evelyn_x86_jit.c
 * Compile (GCC/Clang):
 *   gcc -O2 -ffp-contract=off -o out/evelyn_metal_test evelyn_metal_test.c evelyn_roy3.c evelyn_roy3_ext.c evelyn_cpuid.c evelyn_x86_jit.c -lm -lpthread */
#include "evelyn_roy3.h"
#include "evelyn_roy3_ext.h"
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static int g_pass = 0, g_fail = 0;
#define CHECK(cond, msg) do { \
  if (cond) { g_pass++; } \
  else { g_fail++; printf("  FAIL [%d]: %s\n", __LINE__, (msg)); } \
} while (0)

static void wr_u16_le(unsigned char *p, unsigned short v) { p[0] = (unsigned char)(v & 255); p[1] = (unsigned char)(v >> 8); }
static void wr_u32_le(unsigned char *p, unsigned int v) {
  p[0] = (unsigned char)(v & 255); p[1] = (unsigned char)((v >> 8) & 255);
  p[2] = (unsigned char)((v >> 16) & 255); p[3] = (unsigned char)((v >> 24) & 255);
}
static void wr_f32_le(unsigned char *p, float f) { unsigned int u; memcpy(&u, &f, 4); wr_u32_le(p, u); }

/* Synthesize a valid Banach-aligned (scaleMode == 2) ROY3 model in memory */
static unsigned char *build_synthetic_banach_roy3(size_t *out_len) {
  int VOCAB = 64, CTX = 64, D = 16, L = 2, H = 2, HID = 32, LOOPS = 2;
  size_t hdr = 28; /* 24 + 4 bytes LOOPX */
  size_t layer_sz = (size_t)(4 * D) + 4U * (size_t)D * (size_t)(4 + D) + (size_t)(4 * D) +
                    (size_t)HID * (size_t)(4 + D) + (size_t)D * (size_t)(4 + HID);
  size_t total = hdr + (size_t)VOCAB * (size_t)(4 + D) + (size_t)L * layer_sz + (size_t)(4 * D);
  unsigned char *buf = (unsigned char *)calloc(total, 1);
  size_t off = 0;
  unsigned int rng = 1234567U;
  int r, c, l, i;

  memcpy(buf, "ROY3", 4);
  wr_u32_le(buf + 4, (unsigned int)VOCAB);
  wr_u32_le(buf + 8, (unsigned int)CTX);
  wr_u16_le(buf + 12, (unsigned short)D);
  wr_u16_le(buf + 14, (unsigned short)L);
  wr_u16_le(buf + 16, (unsigned short)H);
  wr_u16_le(buf + 18, (unsigned short)HID);
  /* FLAGS: ROPE(1) | LOOP(4) | LOOPX(16) | (LOOPS << 8) */
  wr_u16_le(buf + 20, (unsigned short)(1 | 4 | 16 | (LOOPS << 8)));
  wr_u16_le(buf + 22, 0);
  /* LOOPX extension: from=0, to=0, scaleMode=2 (Banach!), gammaByte=192 (0.75) */
  buf[24] = 0; buf[25] = 0; buf[26] = 2; buf[27] = 192;
  off = 28;

  /* Token embedding */
  for (r = 0; r < VOCAB; r++) {
    wr_f32_le(buf + off, 0.02f); off += 4;
    for (c = 0; c < D; c++) { rng = rng * 1664525U + 1013904223U; buf[off++] = (unsigned char)((int)(rng & 63) - 32); }
  }
  for (l = 0; l < L; l++) {
    for (i = 0; i < D; i++) { wr_f32_le(buf + off, 1.0f); off += 4; }
    for (i = 0; i < 4; i++) {
      for (r = 0; r < D; r++) {
        wr_f32_le(buf + off, 0.02f); off += 4;
        for (c = 0; c < D; c++) { rng = rng * 1664525U + 1013904223U; buf[off++] = (unsigned char)((int)(rng & 63) - 32); }
      }
    }
    for (i = 0; i < D; i++) { wr_f32_le(buf + off, 1.0f); off += 4; }
    for (r = 0; r < HID; r++) {
      wr_f32_le(buf + off, 0.02f); off += 4;
      for (c = 0; c < D; c++) { rng = rng * 1664525U + 1013904223U; buf[off++] = (unsigned char)((int)(rng & 63) - 32); }
    }
    for (r = 0; r < D; r++) {
      wr_f32_le(buf + off, 0.02f); off += 4;
      for (c = 0; c < HID; c++) { rng = rng * 1664525U + 1013904223U; buf[off++] = (unsigned char)((int)(rng & 63) - 32); }
    }
  }
  for (i = 0; i < D; i++) { wr_f32_le(buf + off, 1.0f); off += 4; }
  *out_len = total;
  return buf;
}

int main(void) {
  EvlSiliconInfo si;
  EvlMetalKernels k;
  EvlRoy3Engine eng_sc, eng_hw;
  size_t r3_len = 0;
  unsigned char *r3_buf;
  char err[256];
  int t;

  printf("=== Evelyn Bare-Metal C + Raw x86 ASM + Mirror-Ternary Test Suite ===\n");
  evl_probe_silicon(&si);
  printf("Detected Silicon: %s | bestTier=%s | L1d=%lu KB | L2=%lu KB | L3=%lu KB | cores=%d\n",
         si.brand, evl_tier_name(si.best_tier),
         (unsigned long)(si.l1d_bytes / 1024), (unsigned long)(si.l2_bytes / 1024),
         (unsigned long)(si.l3_bytes / 1024), si.physical_cores);
  CHECK(si.line_bytes >= 32 && si.logical_cpus >= 1, "CPUID topology valid");

  /* 1. Verify every supported W^X machine-code kernel tier passes startup canary */
  for (t = 0; t <= (int)si.best_tier; t++) {
    int ok = evl_jit_init(&k, &si, (EvlKernelTier)t, 0);
    CHECK(ok && k.canary_ok && k.canary_cosine >= 0.99999, "W^X Q15 kernel canary >= 0.99999");
    evl_jit_free(&k);
  }
  if (si.has_avx2 && si.has_fma) {
    int ok_f32 = evl_jit_init(&k, &si, EVL_TIER_AVX2_FMA, 1);
    CHECK(ok_f32 && k.canary_ok && k.canary_cosine >= 0.999999 && k.canary_max_err < 5e-4f,
          "W^X AVX2 exact_f32 canary cosine >= 0.999999 & max_err < 5e-4");
    evl_jit_free(&k);
  }

  /* 2. Verify Banach scaleMode == 2 ROY3 loads, runs multi-threaded ASM, & matches scalar C89 */
  r3_buf = build_synthetic_banach_roy3(&r3_len);
  evl_roy3_init(&eng_sc);
  evl_roy3_init(&eng_hw);
  evl_roy3_configure_silicon(&eng_sc, EVL_TIER_SCALAR, 1, 1, 1);
  evl_roy3_configure_silicon(&eng_hw, si.best_tier, 1, 0, si.recommended_threads);

  CHECK(evl_roy3_load_buffer(&eng_sc, r3_buf, r3_len, err, sizeof(err)) == 0, err);
  CHECK(evl_roy3_load_buffer(&eng_hw, r3_buf, r3_len, err, sizeof(err)) == 0, err);

  {
    EvlThinkResult r_sc, r_hw;
    evl_roy3_think(&eng_sc, "hello", 8, &r_sc);
    evl_roy3_think(&eng_hw, "hello", 8, &r_hw);
    CHECK(r_sc.steps == r_hw.steps && strcmp(r_sc.text, r_hw.text) == 0,
          "Multi-core raw ASM Q15 matches scalar C89 Banach decode token-for-token");
    evl_think_result_free(&r_sc);
    evl_think_result_free(&r_hw);
  }

  /* 3. Verify runtime setInferenceLoops(4) + TLRA v2 JSON trailer parser */
  CHECK(evl_roy3_set_inference_loops(&eng_hw, 4, 2, 0.70f) == 4 && eng_hw.total_kv_banks == 8,
        "evl_roy3_set_inference_loops expands KV banks to 4 passes");
  {
    const char *json = "{\"loopControl\":{\"g1\":[[0.01,0.01],[0.01,0.01]],\"gf\":[0.02],\"inferenceLoops\":3,\"scaleMode\":2,\"banachGamma\":0.8}}";
    unsigned int jlen = (unsigned int)strlen(json);
    unsigned char *trailer = (unsigned char *)malloc(4 + jlen);
    wr_u32_le(trailer, jlen);
    memcpy(trailer + 4, json, jlen);
    CHECK(evl_roy3_apply_tlora_v2_trailer(&eng_hw, trailer, 0, 4 + jlen) == 1 && eng_hw.h.train_loops == 3,
          "TLRA v2 loopControl trailer applies gains & loop overrides");
    free(trailer);
  }

  /* 4. Verify C Mirror-Folded 14-Entry Ternary LUT across 200 random shapes */
  {
    int seed, ok_all = 1;
    unsigned int rng = 98765U;
    for (seed = 0; seed < 200; seed++) {
      EvlMirrorTernaryTable mt;
      float x[16], y[16];
      int i;
      for (i = 0; i < 16; i++) { rng = rng * 1664525U + 1013904223U; x[i] = ((int)(rng & 255) - 128) * 0.03f; }
      evl_mirror_ternary_pack(&eng_sc.wq[0], &mt);
      evl_mirror_ternary_matvec(&mt, x, y, &si);
      for (i = 0; i < 16; i++) if (!isfinite(y[i])) ok_all = 0;
      evl_mirror_ternary_free(&mt);
    }
    CHECK(ok_all, "C 14-Entry Mirror-Folded Ternary LUT finite & clean across 200 runs");
  }

  /* 5. Verify full TLRA v2 buffer attach (baseCrc + loopControl) & clean detach state restoration */
  {
    const char *j_ok = "{\"baseCrc\":0,\"loopControl\":{\"g1\":[[0.25,0.25],[0.25,0.25]],\"gf\":[0.5],\"inferenceLoops\":4,\"scaleMode\":2,\"banachGamma\":0.65}}";
    unsigned int jlen = (unsigned int)strlen(j_ok);
    size_t tl_len = 40U + 4U + jlen;
    unsigned char *tl = (unsigned char *)calloc(tl_len, 1);
    unsigned int dims_crc;
    float orig_g1_0 = eng_sc.g1[0][0], orig_gf_0 = eng_sc.gf[0];
    int orig_loops = eng_sc.h.train_loops;

    memcpy(tl, "TLRA", 4);
    tl[4] = 2; /* version 2 */
    wr_u16_le(tl + 6, 4);     /* rank */
    wr_f32_le(tl + 8, 8.0f);  /* alpha */
    wr_u32_le(tl + 16, eng_sc.h.VOCAB);
    wr_u32_le(tl + 20, eng_sc.h.CTX);
    wr_u16_le(tl + 24, (unsigned short)eng_sc.h.D);
    wr_u16_le(tl + 26, (unsigned short)eng_sc.h.L);
    wr_u16_le(tl + 28, (unsigned short)eng_sc.h.H);
    wr_u16_le(tl + 30, (unsigned short)eng_sc.h.HID);
    dims_crc = evl_crc32_bytes(tl + 16, 16);
    wr_u32_le(tl + 12, dims_crc);
    wr_u16_le(tl + 32, 0); /* 0 matrix branches, trailer-only loopControl */
    wr_u32_le(tl + 40, jlen);
    memcpy(tl + 44, j_ok, jlen);

    CHECK(evl_roy3_attach_tlora_buffer(&eng_sc, tl, tl_len, err, sizeof(err)) == 0 &&
          eng_sc.h.train_loops == 4 && fabs(eng_sc.g1[0][0] - (orig_g1_0 + 0.25f)) < 1e-5f &&
          fabs(eng_sc.gf[0] - (orig_gf_0 + 0.5f)) < 1e-5f,
          "evl_roy3_attach_tlora_buffer applies TLRA v2 trailer gains & loops");

    evl_roy3_detach_tlora(&eng_sc);
    CHECK(eng_sc.h.train_loops == orig_loops &&
          fabs(eng_sc.g1[0][0] - orig_g1_0) < 1e-6f &&
          fabs(eng_sc.gf[0] - orig_gf_0) < 1e-6f,
          "evl_roy3_detach_tlora restores exact base gains & train_loops");
    free(tl);
  }

  /* 6. Verify PhoneBorg ADR-007/009/034 ARM64 /proc/cpuinfo ISA Ladder & big.LITTLE Thread Selector */
  {
    int hp = 0, dp = 0;
    int allowed[16], big[16];
    /* Mi 8 (Snapdragon 845): foreground cpuset 0-3 (little 1766 MHz), 6-7 (big 2803 MHz) */
    const int mi8_freqs[6] = { 1766400, 1766400, 1766400, 1766400, 2803200, 2803200 };
    /* Prime + Gold + Silver SoC (Snapdragon 8 Gen 1: 4 silver 1.8G, 3 gold 2.5G, 1 prime 3.0G) */
    const int s8g1_cpus[8] = { 0, 1, 2, 3, 4, 5, 6, 7 };
    const int s8g1_freqs[8] = { 1800000, 1800000, 1800000, 1800000, 2500000, 2500000, 2500000, 3000000 };
    int n_mi8;

    CHECK(evl_parse_arm_cpuinfo("Processor : AArch64\nFeatures : fp asimd evtstrm aes pmull sha1 sha2 crc32 asimdhp asimddp\n", &hp, &dp) == EVL_ARM_V82_DOTPROD_FP16 && hp == 1 && dp == 1,
          "Snapdragon 855+/Tensor cpuinfo selects armv8.2-a+dotprod+fp16");
    CHECK(evl_parse_arm_cpuinfo("Features\t: fp asimd aes crc32 atomics fphp asimdhp\n", &hp, &dp) == EVL_ARM_V82_FP16 && hp == 1 && dp == 0,
          "Snapdragon 845 (Mi 8, no dotprod) selects armv8.2-a+fp16 avoiding SIGILL");
    CHECK(evl_parse_arm_cpuinfo("Features : fp asimd evtstrm aes pmull sha1 sha2 crc32\n", &hp, &dp) == EVL_ARM_V8A && hp == 0 && dp == 0,
          "Tegra X1 (2017 Shield TV) selects baseline armv8-a");

    n_mi8 = evl_parse_cpu_list("0-3,6,7", allowed, 16);
    CHECK(n_mi8 == 6 && allowed[0] == 0 && allowed[3] == 3 && allowed[4] == 6 && allowed[5] == 7,
          "evl_parse_cpu_list parses Android Cpus_allowed_list '0-3,6,7'");
    CHECK(evl_choose_arm_threads(allowed, n_mi8, mi8_freqs, "all", big, 16) == 6 &&
          evl_choose_arm_threads(allowed, n_mi8, mi8_freqs, "big", big, 16) == 2 &&
          big[0] == 6 && big[1] == 7,
          "Mi 8 big.LITTLE chooses 6 usable ('all') and 2 Kryo big cores ('big')");
    CHECK(evl_choose_arm_threads(s8g1_cpus, 8, s8g1_freqs, "big", big, 16) == 1 &&
          evl_choose_arm_threads(s8g1_cpus, 8, s8g1_freqs, "rpc", big, 16) == 4,
          "Prime+Gold+Silver SoC: 'big' picks 1 prime core, 'rpc' picks 4 prime+gold cores");
  }

  evl_roy3_free(&eng_sc);
  evl_roy3_free(&eng_hw);
  free(r3_buf);

  printf("evelyn_metal_test: %d passed, %d failed\n", g_pass, g_fail);
  return g_fail ? 1 : 0;
}
