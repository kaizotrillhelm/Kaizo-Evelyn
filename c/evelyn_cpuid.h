/* evelyn_cpuid.h - Bare-metal silicon scanner, OS XSAVE gate, deterministic cache hierarchy
   inspector, and CCX / Hybrid P-Core thread affinity router for Evelyn ROY3.
   Zero external dependencies. Compiles cleanly on MSVC (x64/x86) and GCC/Clang (POSIX/x86/non-x86). */
#ifndef EVELYN_CPUID_H
#define EVELYN_CPUID_H

#include <stddef.h>

#define EVL_MAX_THREADS 64

typedef enum {
  EVL_TIER_SCALAR    = 0, /* Portable C89 (any arch, 32-bit non-SSE2, or --tier scalar) */
  EVL_TIER_SSE2      = 1, /* ~2001-2006 Pentium 4, Athlon 64, 32-bit Windows XP laptops */
  EVL_TIER_SSE41     = 2, /* ~2007-2012 Core 2 Penryn, Nehalem, Phenom II / Bulldozer */
  EVL_TIER_AVX2_FMA  = 3, /* ~2013-2021 Haswell -> Ryzen 5000 / Intel 11th Gen + modern non-512 */
  EVL_TIER_AVX512BW  = 4  /* ~2022-2026+ Zen 4/5 Ryzen 7000/9000/X3D, Ice/Sapphire Rapids */
} EvlKernelTier;

/* ARM64 /proc/cpuinfo variant ladder (PhoneBorg ADR-007 ideas; dzaczek/phoneborg, Apache-2.0):
   avoids SIGILL on Snapdragon 845 (no asimddp) / Tegra X1 (no asimdhp) while using dotprod+fp16 on newer SoCs. */
typedef enum {
  EVL_ARM_NONE             = 0,
  EVL_ARM_V8A              = 1, /* Baseline ARMv8.0-A (Tegra X1 Shield TV, Cortex-A53/A57, 32-bit userland) */
  EVL_ARM_V82_FP16         = 2, /* ARMv8.2-A + FP16 without dotprod (Snapdragon 845 Kryo 385 / Mi 8) */
  EVL_ARM_V82_DOTPROD_FP16 = 3  /* ARMv8.2-A + ASIMDDP + ASIMDHP (Snapdragon 855+, Cortex-A55/A76+, Tensor) */
} EvlArmVariant;

typedef struct {
  char vendor[16];
  char brand[64];
  int is_x86;
  int ptr_bits;           /* 32 or 64 */
  int family;
  int model;
  int stepping;
  int est_year;           /* heuristic silicon era year (e.g. 2004, 2008, 2015, 2020, 2024) */
  const char *era_label;  /* human-readable era tag */

  /* Hardware + OS-verified SIMD flags (never 1 unless XGETBV confirms OS saves registers!) */
  int has_sse2;
  int has_ssse3;
  int has_sse41;
  int has_avx;
  int has_fma;
  int has_avx2;
  int has_avx_vnni;
  int has_avx512f;
  int has_avx512bw;
  int has_avx512_vnni;
  int osxsave_ok;

  /* Cache hierarchy in bytes (per-core L1/L2, shared L3) */
  size_t line_bytes;      /* typically 64 */
  size_t l1i_bytes;       /* typically 32 KB */
  size_t l1d_bytes;       /* typically 32-48 KB */
  size_t l2_bytes;        /* e.g. 256 KB - 6 MB */
  size_t l3_bytes;        /* 0 on Core 2 Duo; 8 MB - 256 MB on modern CPUs */
  size_t pin_budget_bytes;/* 75% of L3 (or L2 when L3 == 0) reserved for hot ROY3 layers */
  int prefetch_hot_dist;  /* byte distance for PREFETCHT0 on cache-pinned layers */
  int prefetch_cold_dist; /* byte distance for PREFETCHNTA on DRAM-streamed layers */

  /* Core & CCX / P-Core topology */
  int logical_cpus;
  int physical_cores;
  int perf_cores;         /* P-cores on hybrid CPUs, else physical_cores */
  int efficiency_cores;   /* E-cores on Intel 12th+ Gen, else 0 */
  int recommended_threads;
  int num_affinity_masks;
  size_t affinity_masks[EVL_MAX_THREADS]; /* ordered: P-cores / 1 thread per physical core first */

  /* ARM64 / Android big.LITTLE fields (PhoneBorg ADR-007, ADR-009, ADR-034) */
  int is_arm;
  int has_asimdhp;        /* ARMv8.2 FP16 ('asimdhp' in /proc/cpuinfo Features) */
  int has_asimddp;        /* ARMv8.2 DotProd ('asimddp' in /proc/cpuinfo Features) */
  int core_ctl_unpinned;  /* 1 on Android/ARM big.LITTLE: never sched_setaffinity onto parked cores! */
  EvlArmVariant arm_variant;

  EvlKernelTier best_tier;
} EvlSiliconInfo;

void evl_probe_silicon(EvlSiliconInfo *info);
const char *evl_tier_name(EvlKernelTier tier);
const char *evl_arm_variant_name(EvlArmVariant v);
EvlArmVariant evl_parse_arm_cpuinfo(const char *cpuinfo_text, int *out_asimdhp, int *out_asimddp);
int evl_parse_cpu_list(const char *list_str, int *out_cpus, int max_cpus);
int evl_choose_arm_threads(const int *allowed_cpus, int num_allowed, const int *max_freq_khz, const char *policy, int *out_big_cores, int max_big);
int evl_pin_current_thread(const EvlSiliconInfo *info, int worker_idx);
void evl_format_silicon_json(const EvlSiliconInfo *info, int active_tier, int exact_f32, size_t kernel_bytes, char *buf, size_t cap);

#endif
