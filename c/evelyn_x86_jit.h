/* evelyn_x86_jit.h - Zero-assembler raw x86-64 / x86-32 machine-code micro-kernel emitter,
   W^X memory manager, runtime prefetch-distance patcher, and startup canary verifier.
   Zero external assembler (no nasm, no masm, no llvm). Every REX, VEX, EVEX, ModR/M, and
   displacement byte is emitted directly into RW memory, patched to the host CPU's exact
   cache hierarchy, flushed, and locked PAGE_EXECUTE_READ (Write-XOR-Execute). */
#ifndef EVELYN_X86_JIT_H
#define EVELYN_X86_JIT_H

#include "evelyn_cpuid.h"
#include <stddef.h>

/* Block size for per-block Q15 (int16) activation quantization: 64 columns = 1 CPU cache line of int8 weights!
   Max possible int32 sum per lane in 64 cols:
     SSE2 (4 lanes, 16 pairs/lane): 16 * 127 * 32767 = 66,582,544 (3.1% of INT32_MAX -> zero overflow!)
     AVX2 (8 lanes,  8 pairs/lane):  8 * 127 * 32767 = 33,291,272 (1.5% of INT32_MAX -> zero overflow!)
     AVX512 (16 lanes, 4 pairs/lane): 4 * 127 * 32767 = 16,645,636 (0.7% of INT32_MAX -> zero overflow!) */
#define EVL_Q15_BLOCK 64

/* ABI-neutral task descriptor passed via single pointer (RCX on Win64, RDI on SysV x64, [ESP+4] on x86-32).
   Fixed byte offsets verified at compile time so raw machine code accesses fields deterministically:
     offset  0: w_rows     (const signed char *) 64-byte-padded int8 rows [row_end * stride]
     offset  8: row_scales (const float *)       per-row ROY3 float32 scales [row_end]
     offset 16: x_q15      (const short *)       per-64-block Q15 quantized activations [stride]
     offset 24: x_bscales  (const float *)       float32 scale per 64-element block [num_blocks]
     offset 32: x_f32      (const float *)       raw float32 activations [stride] (for --exact-f32)
     offset 40: y_out      (float *)             destination vector [row_end]
     offset 48: stride     (size_t / u64)        padded column stride (multiple of 64)
     offset 56: num_blocks (size_t / u64)        stride / 64
     offset 64: row_start  (size_t / u64)        first row for this worker slice
     offset 72: row_end    (size_t / u64)        one-past-last row for this worker slice */
typedef struct {
  const signed char *w_rows;
  const float       *row_scales;
  const short       *x_q15;
  const float       *x_bscales;
  const float       *x_f32;
  float             *y_out;
  size_t             stride;
  size_t             num_blocks;
  size_t             row_start;
  size_t             row_end;
} EvlMatvecTask;

/* --- PASTE INTO c/evelyn_x86_jit.h RIGHT AFTER EvlMatvecTask DEFINITION --- */
#if defined(_M_X64) || defined(__x86_64__)
typedef char evl_abi_assert_x64_w_rows    [(offsetof(EvlMatvecTask, w_rows)     ==  0) ? 1 : -1];
typedef char evl_abi_assert_x64_row_scales[(offsetof(EvlMatvecTask, row_scales) ==  8) ? 1 : -1];
typedef char evl_abi_assert_x64_x_q15     [(offsetof(EvlMatvecTask, x_q15)      == 16) ? 1 : -1];
typedef char evl_abi_assert_x64_x_bscales [(offsetof(EvlMatvecTask, x_bscales)  == 24) ? 1 : -1];
typedef char evl_abi_assert_x64_x_f32     [(offsetof(EvlMatvecTask, x_f32)      == 32) ? 1 : -1];
typedef char evl_abi_assert_x64_y_out     [(offsetof(EvlMatvecTask, y_out)      == 40) ? 1 : -1];
typedef char evl_abi_assert_x64_stride    [(offsetof(EvlMatvecTask, stride)     == 48) ? 1 : -1];
typedef char evl_abi_assert_x64_num_blocks[(offsetof(EvlMatvecTask, num_blocks) == 56) ? 1 : -1];
typedef char evl_abi_assert_x64_row_start [(offsetof(EvlMatvecTask, row_start)  == 64) ? 1 : -1];
typedef char evl_abi_assert_x64_row_end   [(offsetof(EvlMatvecTask, row_end)    == 72) ? 1 : -1];
#elif defined(_M_IX86) || defined(__i386__)
typedef char evl_abi_assert_x86_w_rows    [(offsetof(EvlMatvecTask, w_rows)     ==  0) ? 1 : -1];
typedef char evl_abi_assert_x86_row_scales[(offsetof(EvlMatvecTask, row_scales) ==  4) ? 1 : -1];
typedef char evl_abi_assert_x86_x_q15     [(offsetof(EvlMatvecTask, x_q15)      ==  8) ? 1 : -1];
typedef char evl_abi_assert_x86_x_bscales [(offsetof(EvlMatvecTask, x_bscales)  == 12) ? 1 : -1];
typedef char evl_abi_assert_x86_x_f32     [(offsetof(EvlMatvecTask, x_f32)      == 16) ? 1 : -1];
typedef char evl_abi_assert_x86_y_out     [(offsetof(EvlMatvecTask, y_out)      == 20) ? 1 : -1];
typedef char evl_abi_assert_x86_stride    [(offsetof(EvlMatvecTask, stride)     == 24) ? 1 : -1];
typedef char evl_abi_assert_x86_num_blocks[(offsetof(EvlMatvecTask, num_blocks) == 28) ? 1 : -1];
typedef char evl_abi_assert_x86_row_start [(offsetof(EvlMatvecTask, row_start)  == 32) ? 1 : -1];
typedef char evl_abi_assert_x86_row_end   [(offsetof(EvlMatvecTask, row_end)    == 36) ? 1 : -1];
#endif

typedef void (*EvlRawKernelFn)(const EvlMatvecTask *task);

typedef struct {
  EvlKernelTier tier;
  int exact_f32;
  void *exec_page;
  size_t page_bytes;
  size_t hot_code_bytes;
  size_t cold_code_bytes;
  EvlRawKernelFn fn_hot;   /* Cache-pinned layers: patched with PREFETCHT0 + hot distance */
  EvlRawKernelFn fn_cold;  /* DRAM-streamed layers: patched with PREFETCHNTA + cold distance */
  double canary_cosine;    /* Startup self-test cosine similarity vs C89 reference */
  float  canary_max_err;   /* Startup self-test max absolute error vs C89 reference */
  int    canary_ok;
} EvlMetalKernels;

/* Quantize float32 x[0..cols-1] into 64-aligned x_q15[0..stride-1] + x_bscales[0..stride/64-1] */
void evl_quantize_x_q15(const float *x, size_t cols, size_t stride, short *x_q15, float *x_bscales);

/* Reference C89 scalar executors (exact f32 and Q15) */
void evl_kernel_scalar_f32(const EvlMatvecTask *task);
void evl_kernel_scalar_q15(const EvlMatvecTask *task);

/* Build, W^X-lock, and canary-verify raw machine-code kernels for the requested tier.
   Automatically steps down to a lower tier if the 0.5 ms hardware canary check ever disagrees. */
int  evl_jit_init(EvlMetalKernels *k, const EvlSiliconInfo *silicon, EvlKernelTier requested_tier, int exact_f32);
void evl_jit_free(EvlMetalKernels *k);

/* Export raw machine-code bytes as hex string (for inspection / xxd parity audit) */
size_t evl_jit_dump_hex(const EvlMetalKernels *k, char *hex_out, size_t hex_cap);

#endif
