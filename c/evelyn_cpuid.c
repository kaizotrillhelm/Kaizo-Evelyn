/* evelyn_cpuid.c - Bare-metal CPUID + XGETBV + Cache/Core Topology Scanner. */
#include "evelyn_cpuid.h"
#include <stdio.h>
#include <string.h>

#if defined(_WIN32)
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>
#else
#if defined(__linux__)
#define _GNU_SOURCE
#include <sched.h>
#endif
#include <unistd.h>
#endif

#if defined(_MSC_VER) && (defined(_M_X64) || defined(_M_IX86))
#include <intrin.h>
#define EVL_ARCH_X86 1
static void evl_cpuid_ex(int leaf, int subleaf, unsigned int out[4]) {
  int regs[4];
  __cpuidex(regs, leaf, subleaf);
  out[0] = (unsigned int)regs[0];
  out[1] = (unsigned int)regs[1];
  out[2] = (unsigned int)regs[2];
  out[3] = (unsigned int)regs[3];
}
static unsigned long long evl_xgetbv0(void) {
  return _xgetbv(0);
}
#elif (defined(__GNUC__) || defined(__clang__)) && (defined(__x86_64__) || defined(__i386__))
#define EVL_ARCH_X86 1
static void evl_cpuid_ex(int leaf, int subleaf, unsigned int out[4]) {
  unsigned int a, b, c, d;
#if defined(__i386__) && defined(__PIC__)
  __asm__ __volatile__(
    "xchgl %%ebx, %1\n\t"
    "cpuid\n\t"
    "xchgl %%ebx, %1\n\t"
    : "=a"(a), "=&r"(b), "=c"(c), "=d"(d)
    : "0"(leaf), "2"(subleaf));
#else
  __asm__ __volatile__(
    "cpuid"
    : "=a"(a), "=b"(b), "=c"(c), "=d"(d)
    : "a"(leaf), "c"(subleaf));
#endif
  out[0] = a; out[1] = b; out[2] = c; out[3] = d;
}
static unsigned long long evl_xgetbv0(void) {
  unsigned int eax, edx;
  /* Raw XGETBV bytes: 0F 01 D0 (zero assembler mnemonic dependency on old binutils) */
  __asm__ __volatile__(".byte 0x0f, 0x01, 0xd0" : "=a"(eax), "=d"(edx) : "c"(0));
  return ((unsigned long long)edx << 32) | (unsigned long long)eax;
}
#else
#define EVL_ARCH_X86 0
static void evl_cpuid_ex(int leaf, int subleaf, unsigned int out[4]) {
  (void)leaf; (void)subleaf;
  out[0] = out[1] = out[2] = out[3] = 0;
}
static unsigned long long evl_xgetbv0(void) { return 0; }
#endif

static void trim_spaces(char *s) {
  char *p = s;
  size_t len;
  while (*p == ' ') p++;
  if (p != s) memmove(s, p, strlen(p) + 1);
  len = strlen(s);
  while (len > 0 && (s[len - 1] == ' ' || s[len - 1] == '\r' || s[len - 1] == '\n')) {
    s[--len] = '\0';
  }
}

const char *evl_tier_name(EvlKernelTier tier) {
  switch (tier) {
    case EVL_TIER_SCALAR:   return "K0_SCALAR_C89";
    case EVL_TIER_SSE2:     return "K1_RAW_SSE2_Q15";
    case EVL_TIER_SSE41:    return "K2_RAW_SSE41_SSSE3_Q15";
    case EVL_TIER_AVX2_FMA: return "K3_RAW_AVX2_FMA_Q15";
    case EVL_TIER_AVX512BW: return "K4_RAW_AVX512BW_Q15";
    default:                return "UNKNOWN";
  }
}

/* =========================================================================
   ARM64 /proc/cpuinfo Feature Ladder & big.LITTLE core_ctl Thread Selector
   (Clean-room C89 from dzaczek/phoneborg ADR-007, ADR-009, ADR-034, Apache-2.0)
   ========================================================================= */
const char *evl_arm_variant_name(EvlArmVariant v) {
  switch (v) {
    case EVL_ARM_V82_DOTPROD_FP16: return "armv8.2-a+dotprod+fp16";
    case EVL_ARM_V82_FP16:         return "armv8.2-a+fp16";
    case EVL_ARM_V8A:              return "armv8-a";
    default:                       return "none";
  }
}

static int ascii_tolower_c(int c) {
  return (c >= 'A' && c <= 'Z') ? (c + ('a' - 'A')) : c;
}

static int token_eq_ci(const char *a, size_t alen, const char *b) {
  size_t i;
  for (i = 0; i < alen; i++) {
    if (b[i] == '\0' || ascii_tolower_c((unsigned char)a[i]) != ascii_tolower_c((unsigned char)b[i])) return 0;
  }
  return b[alen] == '\0';
}

EvlArmVariant evl_parse_arm_cpuinfo(const char *cpuinfo_text, int *out_asimdhp, int *out_asimddp) {
  int hp = 0, dp = 0, saw_features = 0;
  const char *p = cpuinfo_text;
  if (out_asimdhp) *out_asimdhp = 0;
  if (out_asimddp) *out_asimddp = 0;
  if (!p) return EVL_ARM_NONE;

  while (*p) {
    const char *line = p;
    const char *eol = strchr(line, '\n');
    const char *colon;
    size_t line_len = eol ? (size_t)(eol - line) : strlen(line);
    p = eol ? (eol + 1) : (line + line_len);

    colon = (const char *)memchr(line, ':', line_len);
    if (!colon) continue;
    {
      const char *ks = line, *ke = colon;
      while (ks < ke && (*ks == ' ' || *ks == '\t')) ks++;
      while (ke > ks && (ke[-1] == ' ' || ke[-1] == '\t')) ke--;
      if (!token_eq_ci(ks, (size_t)(ke - ks), "features")) continue;
    }
    saw_features = 1;
    {
      const char *vs = colon + 1;
      const char *ve = line + line_len;
      while (vs < ve) {
        const char *ts;
        while (vs < ve && (*vs == ' ' || *vs == '\t' || *vs == '\r')) vs++;
        ts = vs;
        while (vs < ve && *vs != ' ' && *vs != '\t' && *vs != '\r') vs++;
        if (vs > ts) {
          if (token_eq_ci(ts, (size_t)(vs - ts), "asimdhp")) hp = 1;
          else if (token_eq_ci(ts, (size_t)(vs - ts), "asimddp")) dp = 1;
        }
      }
    }
    break;
  }
  if (out_asimdhp) *out_asimdhp = hp;
  if (out_asimddp) *out_asimddp = dp;
  if (!saw_features) return EVL_ARM_NONE;
  if (dp && hp) return EVL_ARM_V82_DOTPROD_FP16;
  if (hp) return EVL_ARM_V82_FP16;
  return EVL_ARM_V8A;
}

int evl_parse_cpu_list(const char *list_str, int *out_cpus, int max_cpus) {
  int count = 0;
  const char *p = list_str;
  if (!p || !out_cpus || max_cpus <= 0) return 0;
  while (*p) {
    const char *part = p;
    const char *comma = strchr(part, ',');
    size_t len = comma ? (size_t)(comma - part) : strlen(part);
    const char *dash;
    p = comma ? (comma + 1) : (part + len);
    while (len > 0 && (*part == ' ' || *part == '\t')) { part++; len--; }
    while (len > 0 && (part[len - 1] == ' ' || part[len - 1] == '\t' || part[len - 1] == '\r' || part[len - 1] == '\n')) len--;
    if (len == 0) continue;
    dash = (const char *)memchr(part, '-', len);
    if (dash) {
      int lo = 0, hi = 0, ok1 = 0, ok2 = 0, c;
      const char *s1 = part, *s2 = dash + 1, *e2 = part + len;
      while (s1 < dash && *s1 >= '0' && *s1 <= '9') { lo = lo * 10 + (*s1 - '0'); s1++; ok1 = 1; }
      while (s2 < e2 && (*s2 == ' ' || *s2 == '\t')) s2++;
      while (s2 < e2 && *s2 >= '0' && *s2 <= '9') { hi = hi * 10 + (*s2 - '0'); s2++; ok2 = 1; }
      if (!ok1 || !ok2 || hi < lo) continue;
      for (c = lo; c <= hi && count < max_cpus; c++) out_cpus[count++] = c;
    } else {
      int val = 0, okv = 0;
      const char *s = part, *e = part + len;
      while (s < e && *s >= '0' && *s <= '9') { val = val * 10 + (*s - '0'); s++; okv = 1; }
      if (okv && count < max_cpus) out_cpus[count++] = val;
    }
  }
  return count;
}

int evl_choose_arm_threads(const int *allowed_cpus, int num_allowed, const int *max_freq_khz, const char *policy, int *out_big_cores, int max_big) {
  int highest = 0, lowest = 0, big_n = 0, not_little = 0, i;
  if (!allowed_cpus || num_allowed <= 0) return 1;
  if (max_freq_khz) {
    for (i = 0; i < num_allowed; i++) {
      int f = max_freq_khz[i];
      if (f > highest) highest = f;
      if (f > 0 && (lowest == 0 || f < lowest)) lowest = f;
    }
    if (highest > 0) {
      int thresh = (highest * 9) / 10; /* >= 90% of peak max_freq */
      for (i = 0; i < num_allowed; i++) {
        if (max_freq_khz[i] >= thresh) {
          if (out_big_cores && big_n < max_big) out_big_cores[big_n] = allowed_cpus[i];
          big_n++;
        }
        if (lowest > 0 && max_freq_khz[i] > lowest) not_little++;
      }
    }
  }
  if (policy && strcmp(policy, "big") == 0 && big_n > 0) return big_n;
  if (policy && strcmp(policy, "rpc") == 0 && not_little > 0) return not_little;
  return num_allowed;
}

#if EVL_ARCH_X86
static void probe_x86_caches_cpuid(EvlSiliconInfo *info, unsigned int max_std, unsigned int max_ext) {
  unsigned int r[4];
  int idx;
  /* Deterministic cache parameters: Leaf 0x04 (Intel) or 0x8000001D (AMD Zen/modern) */
  unsigned int leaf = 0;
  if (strcmp(info->vendor, "AuthenticAMD") == 0 && max_ext >= 0x8000001DU) {
    evl_cpuid_ex((int)0x8000001DU, 0, r);
    if ((r[0] & 0x1FU) != 0) leaf = 0x8000001DU;
  }
  if (leaf == 0 && max_std >= 4U) leaf = 4U;

  if (leaf != 0) {
    for (idx = 0; idx < 8; idx++) {
      unsigned int ctype, level, line, parts, ways, sets;
      size_t sz;
      evl_cpuid_ex((int)leaf, idx, r);
      ctype = r[0] & 0x1FU;
      if (ctype == 0) break;
      level = (r[0] >> 5) & 0x7U;
      line  = (r[1] & 0xFFFU) + 1U;
      parts = ((r[1] >> 12) & 0x3FFU) + 1U;
      ways  = ((r[1] >> 22) & 0x3FFU) + 1U;
      sets  = r[2] + 1U;
      sz = (size_t)ways * (size_t)parts * (size_t)line * (size_t)sets;
      if (line >= 32 && line <= 256) info->line_bytes = (size_t)line;
      if (level == 1 && (ctype == 1 || ctype == 3)) info->l1d_bytes = sz;
      else if (level == 1 && ctype == 2) info->l1i_bytes = sz;
      else if (level == 2) info->l2_bytes = sz;
      else if (level == 3 && sz > info->l3_bytes) info->l3_bytes = sz;
    }
  }

  /* Fallback for pre-2010 AMD Athlon 64 / Phenom & older chips via 0x80000005 / 0x80000006 */
  if (max_ext >= 0x80000006U) {
    if (info->l1d_bytes == 0 && max_ext >= 0x80000005U) {
      evl_cpuid_ex((int)0x80000005U, 0, r);
      info->l1d_bytes = (size_t)((r[2] >> 24) & 0xFFU) * 1024U;
      info->l1i_bytes = (size_t)((r[3] >> 24) & 0xFFU) * 1024U;
    }
    evl_cpuid_ex((int)0x80000006U, 0, r);
    if (info->l2_bytes == 0) {
      info->l2_bytes = (size_t)((r[2] >> 16) & 0xFFFFU) * 1024U;
    }
    if (info->l3_bytes == 0) {
      size_t l3_512k = (size_t)((r[3] >> 18) & 0x3FFFU);
      if (l3_512k > 0) info->l3_bytes = l3_512k * 512U * 1024U;
    }
  }
}
#endif

#if defined(_WIN32)
/* Dynamic lookup of GetLogicalProcessorInformationEx so the same .exe still loads on Windows XP! */
typedef BOOL (WINAPI *PFN_GetLogicalProcessorInformation)(PSYSTEM_LOGICAL_PROCESSOR_INFORMATION, PDWORD);

static void probe_win32_topology(EvlSiliconInfo *info) {
  SYSTEM_INFO si;
  HMODULE k32;
  PFN_GetLogicalProcessorInformation fnInfo;
  size_t pcore_masks[EVL_MAX_THREADS];
  size_t ecore_masks[EVL_MAX_THREADS];
  int np = 0, ne = 0, i;

  GetSystemInfo(&si);
  info->logical_cpus = (int)si.dwNumberOfProcessors;
  if (info->logical_cpus < 1) info->logical_cpus = 1;

  k32 = GetModuleHandleA("kernel32.dll");
  fnInfo = k32 ? (PFN_GetLogicalProcessorInformation)GetProcAddress(k32, "GetLogicalProcessorInformation") : NULL;
  if (fnInfo) {
    DWORD bytes = 0;
    fnInfo(NULL, &bytes);
    if (bytes > 0 && bytes < 1024 * 1024) {
      PSYSTEM_LOGICAL_PROCESSOR_INFORMATION buf = (PSYSTEM_LOGICAL_PROCESSOR_INFORMATION)HeapAlloc(GetProcessHeap(), 0, bytes);
      if (buf && fnInfo(buf, &bytes)) {
        DWORD count = bytes / (DWORD)sizeof(SYSTEM_LOGICAL_PROCESSOR_INFORMATION);
        DWORD idx;
        size_t max_l3 = 0;
        int phys = 0;
        for (idx = 0; idx < count; idx++) {
          if (buf[idx].Relationship == RelationProcessorCore) {
            ULONG_PTR mask = buf[idx].ProcessorMask;
            /* Pick lowest set bit of each physical core so SMT hyperthreads never contend on port 0/1 */
            ULONG_PTR first_thread = mask & (~mask + 1);
            int bits = 0;
            ULONG_PTR tmp = mask;
            while (tmp) { bits += (int)(tmp & 1); tmp >>= 1; }
            phys++;
            /* On Intel Hybrid (Alder/Raptor Lake), P-cores have 2 SMT threads while E-cores have 1! */
            if (bits >= 2) {
              if (np < EVL_MAX_THREADS) pcore_masks[np++] = (size_t)first_thread;
            } else {
              if (ne < EVL_MAX_THREADS) ecore_masks[ne++] = (size_t)first_thread;
            }
          } else if (buf[idx].Relationship == RelationCache) {
            CACHE_DESCRIPTOR *cd = &buf[idx].Cache;
            if (cd->LineSize >= 32 && cd->LineSize <= 256) info->line_bytes = cd->LineSize;
            if (cd->Level == 1 && (cd->Type == CacheData || cd->Type == CacheUnified)) info->l1d_bytes = cd->Size;
            else if (cd->Level == 1 && cd->Type == CacheInstruction) info->l1i_bytes = cd->Size;
            else if (cd->Level == 2 && cd->Size > info->l2_bytes) info->l2_bytes = cd->Size;
            else if (cd->Level == 3) max_l3 += cd->Size; /* Sum across CCXs (e.g. 2x 32 MB on dual-CCD Ryzen!) */
          }
        }
        if (phys > 0) info->physical_cores = phys;
        if (max_l3 > info->l3_bytes) info->l3_bytes = max_l3;
      }
      if (buf) HeapFree(GetProcessHeap(), 0, buf);
    }
  }

  if (info->physical_cores < 1) info->physical_cores = info->logical_cpus;
  if (np > 0 && ne > 0) {
    /* Hybrid CPU detected (e.g. P-cores + E-cores): put P-cores first, keep recommended_threads = P-cores */
    info->perf_cores = np;
    info->efficiency_cores = ne;
    info->recommended_threads = np;
    info->num_affinity_masks = 0;
    for (i = 0; i < np && info->num_affinity_masks < EVL_MAX_THREADS; i++) {
      info->affinity_masks[info->num_affinity_masks++] = pcore_masks[i];
    }
    for (i = 0; i < ne && info->num_affinity_masks < EVL_MAX_THREADS; i++) {
      info->affinity_masks[info->num_affinity_masks++] = ecore_masks[i];
    }
  } else {
    /* Homogeneous cores (e.g. Ryzen CCX, Xeon, Core 2 Duo/Quad, or non-HT CPU) */
    int total = np + ne;
    info->perf_cores = info->physical_cores;
    info->efficiency_cores = 0;
    /* Cap default CCX thread group to 8 physical cores when dual-CCD (>= 64 MB L3 & >= 12 cores)
       so L3-pinned ROY3 layers stay inside a single shared CCX L3 without Infinity Fabric cross-talk! */
    info->recommended_threads = (info->physical_cores > 8 && info->l3_bytes >= 64 * 1024 * 1024)
                                  ? 8 : info->physical_cores;
    info->num_affinity_masks = 0;
    if (total > 0) {
      for (i = 0; i < np && info->num_affinity_masks < EVL_MAX_THREADS; i++)
        info->affinity_masks[info->num_affinity_masks++] = pcore_masks[i];
      for (i = 0; i < ne && info->num_affinity_masks < EVL_MAX_THREADS; i++)
        info->affinity_masks[info->num_affinity_masks++] = ecore_masks[i];
    } else {
      for (i = 0; i < info->logical_cpus && i < (int)(sizeof(size_t) * 8) && i < EVL_MAX_THREADS; i++) {
        info->affinity_masks[info->num_affinity_masks++] = ((size_t)1 << i);
      }
    }
  }
  if (info->recommended_threads > EVL_MAX_THREADS) info->recommended_threads = EVL_MAX_THREADS;
}
#else
static void probe_posix_topology(EvlSiliconInfo *info) {
  long n = sysconf(_SC_NPROCESSORS_ONLN);
  int i;
  info->logical_cpus = (n > 0) ? (int)n : 1;
  info->physical_cores = info->logical_cpus > 1 ? (info->logical_cpus / 2) : 1;
  if (info->physical_cores < 1) info->physical_cores = 1;
  info->perf_cores = info->physical_cores;
  info->efficiency_cores = 0;
  info->recommended_threads = info->physical_cores;
  if (info->recommended_threads > EVL_MAX_THREADS) info->recommended_threads = EVL_MAX_THREADS;
  info->num_affinity_masks = 0;
  for (i = 0; i < info->logical_cpus && i < (int)(sizeof(size_t) * 8) && i < EVL_MAX_THREADS; i++) {
    info->affinity_masks[info->num_affinity_masks++] = ((size_t)1 << i);
  }
}
#endif

void evl_probe_silicon(EvlSiliconInfo *info) {
  memset(info, 0, sizeof(*info));
  info->ptr_bits = (int)(sizeof(void *) * 8);
  info->line_bytes = 64;
  info->l1i_bytes = 32 * 1024;
  info->l1d_bytes = 32 * 1024;
  info->l2_bytes  = 512 * 1024;
  info->l3_bytes  = 0;
  strcpy(info->vendor, "Generic");
  strcpy(info->brand, "Portable C89 Processor");
  info->est_year = 2000;
  info->era_label = "portable_c89";
  info->best_tier = EVL_TIER_SCALAR;

#if EVL_ARCH_X86
  {
    unsigned int r[4], max_std = 0, max_ext = 0;
    info->is_x86 = 1;
    evl_cpuid_ex(0, 0, r);
    max_std = r[0];
    memcpy(info->vendor + 0, &r[1], 4);
    memcpy(info->vendor + 4, &r[3], 4);
    memcpy(info->vendor + 8, &r[2], 4);
    info->vendor[12] = '\0';

    evl_cpuid_ex((int)0x80000000U, 0, r);
    max_ext = r[0];
    if (max_ext >= 0x80000004U) {
      unsigned int b[12];
      evl_cpuid_ex((int)0x80000002U, 0, &b[0]);
      evl_cpuid_ex((int)0x80000003U, 0, &b[4]);
      evl_cpuid_ex((int)0x80000004U, 0, &b[8]);
      memcpy(info->brand, b, 48);
      info->brand[48] = '\0';
      trim_spaces(info->brand);
    } else {
      strcpy(info->brand, info->vendor);
    }

    if (max_std >= 1U) {
      int base_fam, ext_fam, base_mod, ext_mod;
      int hw_osxsave, hw_avx, hw_fma;
      unsigned long long xcr0 = 0;

      evl_cpuid_ex(1, 0, r);
      info->stepping = (int)(r[0] & 0xFU);
      base_mod = (int)((r[0] >> 4) & 0xFU);
      base_fam = (int)((r[0] >> 8) & 0xFU);
      ext_mod  = (int)((r[0] >> 16) & 0xFU);
      ext_fam  = (int)((r[0] >> 20) & 0xFFU);
      info->family = (base_fam == 0xF) ? (base_fam + ext_fam) : base_fam;
      info->model  = (base_fam == 0x6 || base_fam == 0xF) ? ((ext_mod << 4) | base_mod) : base_mod;

      info->has_sse2  = (r[3] & (1U << 26)) != 0;
      info->has_ssse3 = (r[2] & (1U << 9))  != 0;
      info->has_sse41 = (r[2] & (1U << 19)) != 0;
      hw_osxsave      = (r[2] & (1U << 27)) != 0;
      hw_avx          = (r[2] & (1U << 28)) != 0;
      hw_fma          = (r[2] & (1U << 12)) != 0;

      if (hw_osxsave) {
        xcr0 = evl_xgetbv0();
        /* Bits 1 (XMM) and 2 (YMM) must both be saved by the OS to execute VEX 256-bit instructions safely */
        if ((xcr0 & 0x6ULL) == 0x6ULL) {
          info->osxsave_ok = 1;
          info->has_avx = hw_avx;
          info->has_fma = hw_avx && hw_fma;
        }
      }

      if (max_std >= 7U && info->osxsave_ok) {
        unsigned int r7[4], r7_1[4];
        evl_cpuid_ex(7, 0, r7);
        if (info->has_avx && (r7[1] & (1U << 5)) != 0) {
          info->has_avx2 = 1;
        }
        /* Subleaf 1: AVX-VNNI (EAX bit 4) */
        if (r7[0] >= 1U) {
          evl_cpuid_ex(7, 1, r7_1);
          if (info->has_avx2 && (r7_1[0] & (1U << 4)) != 0) {
            info->has_avx_vnni = 1;
          }
        }
        /* ZMM OS state: XCR0 bits 5 (opmask), 6 (ZMM_Hi256), 7 (Hi16_ZMM) = 0xE0, plus XMM/YMM = 0xE6 */
        if ((xcr0 & 0xE6ULL) == 0xE6ULL) {
          if ((r7[1] & (1U << 16)) != 0) info->has_avx512f = 1;
          if (info->has_avx512f && (r7[1] & (1U << 30)) != 0) info->has_avx512bw = 1;
          if (info->has_avx512f && (r7[2] & (1U << 11)) != 0) info->has_avx512_vnni = 1;
        }
      }
    }
    probe_x86_caches_cpuid(info, max_std, max_ext);
  }
#endif

#if defined(_WIN32)
  probe_win32_topology(info);
#else
  probe_posix_topology(info);
#endif

  /* Compute cache pinning budget and adaptive prefetch byte distances */
  if (info->l3_bytes > 0) {
    info->pin_budget_bytes = (info->l3_bytes * 3U) / 4U; /* Keep 75% of L3 for pinned ROY3 weight layers */
    info->prefetch_hot_dist = 256;
    info->prefetch_cold_dist = 512;
  } else {
    /* Pre-2010 Core 2 Duo / Pentium 4 / Athlon 64 X2: L3 is 0, L2 is the last-level cache! */
    info->pin_budget_bytes = (info->l2_bytes * 5U) / 8U;
    info->prefetch_hot_dist = 128;
    info->prefetch_cold_dist = 256;
  }

  /* Select highest safe raw machine-code tier (currently 64-bit JIT for x64, SSE2/Scalar on 32-bit) */
  if (info->is_x86 && info->ptr_bits == 64) {
    if (info->has_avx512bw) {
      info->best_tier = EVL_TIER_AVX512BW;
      info->est_year = 2023;
      info->era_label = "modern_avx512_zen4_plus";
    } else if (info->has_avx2 && info->has_fma) {
      info->best_tier = EVL_TIER_AVX2_FMA;
      info->est_year = info->has_avx_vnni ? 2022 : (info->l3_bytes >= 32 * 1024 * 1024 ? 2020 : 2015);
      info->era_label = info->l3_bytes >= 32 * 1024 * 1024 ? "modern_ccx_avx2" : "mainstream_avx2_fma";
    } else if (info->has_sse41 && info->has_ssse3) {
      info->best_tier = EVL_TIER_SSE41;
      info->est_year = 2008;
      info->era_label = "classic_pre2012_sse41";
    } else if (info->has_sse2) {
      info->best_tier = EVL_TIER_SSE2;
      info->est_year = 2005;
      info->era_label = "vintage_pre2007_sse2";
    }
  } else if (info->is_x86 && info->ptr_bits == 32 && info->has_sse2) {
    info->best_tier = EVL_TIER_SSE2;
    info->est_year = 2004;
    info->era_label = "vintage_x86_32_sse2";
  }
#if defined(__aarch64__) || defined(_M_ARM64) || defined(__arm__)
  {
    FILE *fc = fopen("/proc/cpuinfo", "rb");
    info->is_arm = 1;
    info->core_ctl_unpinned = 1; /* ADR-009: never sched_setaffinity onto core_ctl parked big cores */
    strcpy(info->vendor, "ARM");
    if (fc) {
      char cbuf[8192];
      size_t nr = fread(cbuf, 1, sizeof(cbuf) - 1, fc);
      cbuf[nr] = '\0';
      fclose(fc);
      info->arm_variant = evl_parse_arm_cpuinfo(cbuf, &info->has_asimdhp, &info->has_asimddp);
      strcpy(info->brand, evl_arm_variant_name(info->arm_variant));
      info->era_label = info->has_asimddp ? "arm64_v82_dotprod" : (info->has_asimdhp ? "arm64_v82_fp16" : "arm64_v80_base");
      info->est_year = info->has_asimddp ? 2020 : (info->has_asimdhp ? 2018 : 2015);
    } else {
      info->arm_variant = EVL_ARM_V8A;
      strcpy(info->brand, "ARM64 Processor");
      info->era_label = "arm64_generic";
    }
  }
#endif
}

int evl_pin_current_thread(const EvlSiliconInfo *info, int worker_idx) {
  if (!info || info->core_ctl_unpinned || info->num_affinity_masks <= 0 || worker_idx < 0) return 0;
#if defined(_WIN32)
  {
    size_t mask = info->affinity_masks[worker_idx % info->num_affinity_masks];
    if (mask == 0) return 0;
    return SetThreadAffinityMask(GetCurrentThread(), (DWORD_PTR)mask) != 0 ? 1 : 0;
  }
#elif defined(__linux__)
  {
    size_t mask = info->affinity_masks[worker_idx % info->num_affinity_masks];
    cpu_set_t cpuset;
    int bit;
    CPU_ZERO(&cpuset);
    for (bit = 0; bit < (int)(sizeof(size_t) * 8); bit++) {
      if (mask & ((size_t)1 << bit)) CPU_SET(bit, &cpuset);
    }
    return sched_setaffinity(0, sizeof(cpuset), &cpuset) == 0 ? 1 : 0;
  }
#else
  (void)info; (void)worker_idx;
  return 0;
#endif
}

void evl_format_silicon_json(const EvlSiliconInfo *info, int active_tier, int exact_f32, size_t kernel_bytes, char *buf, size_t cap) {
  char safe_brand[96];
  size_t i, j = 0;
  for (i = 0; info->brand[i] && j + 2 < sizeof(safe_brand); i++) {
    char c = info->brand[i];
    if (c == '"' || c == '\\') safe_brand[j++] = '_';
    else if (c >= 32 && c < 127) safe_brand[j++] = c;
  }
  safe_brand[j] = '\0';
  snprintf(buf, cap,
    "{\"vendor\":\"%s\",\"brand\":\"%s\",\"ptrBits\":%d,\"family\":%d,\"model\":%d,"
    "\"estYear\":%d,\"era\":\"%s\",\"bestTier\":\"%s\",\"activeTier\":\"%s\","
    "\"precision\":\"%s\",\"kernelBytes\":%lu,"
    "\"isa\":{\"sse2\":%d,\"ssse3\":%d,\"sse41\":%d,\"avx2\":%d,\"fma\":%d,\"avxVnni\":%d,\"avx512bw\":%d},"
    "\"cache\":{\"line\":%lu,\"l1i\":%lu,\"l1d\":%lu,\"l2\":%lu,\"l3\":%lu,\"pinBudget\":%lu,"
    "\"prefetchHot\":%d,\"prefetchCold\":%d},"
    "\"cores\":{\"logical\":%d,\"physical\":%d,\"perfCores\":%d,\"effCores\":%d,\"recommendedThreads\":%d}}",
    info->vendor, safe_brand, info->ptr_bits, info->family, info->model,
    info->est_year, info->era_label,
    evl_tier_name(info->best_tier), evl_tier_name((EvlKernelTier)active_tier),
    exact_f32 ? "exact_f32" : "q15_int16", (unsigned long)kernel_bytes,
    info->has_sse2, info->has_ssse3, info->has_sse41, info->has_avx2, info->has_fma, info->has_avx_vnni, info->has_avx512bw,
    (unsigned long)info->line_bytes, (unsigned long)info->l1i_bytes, (unsigned long)info->l1d_bytes,
    (unsigned long)info->l2_bytes, (unsigned long)info->l3_bytes, (unsigned long)info->pin_budget_bytes,
    info->prefetch_hot_dist, info->prefetch_cold_dist,
    info->logical_cpus, info->physical_cores, info->perf_cores, info->efficiency_cores, info->recommended_threads);
}
