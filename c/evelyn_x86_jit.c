/* evelyn_x86_jit.c - Raw x86-64 / x86-32 machine-code emitter + W^X runtime specializer.
   Every instruction is emitted directly as verified machine bytes (REX, VEX, EVEX, ModR/M, SIB, disp32)
   with zero external assembler, then validated by a live canary test before serving a single token. */
#include "evelyn_x86_jit.h"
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
#include <sys/mman.h>
#endif

/* ======================================================================
   1. PER-64-BLOCK Q15 QUANTIZER & PORTABLE C89 REFERENCE KERNELS
   ====================================================================== */
void evl_quantize_x_q15(const float *x, size_t cols, size_t stride, short *x_q15, float *x_bscales) {
  size_t num_blocks = stride / EVL_Q15_BLOCK;
  size_t b, i, idx;
  for (b = 0; b < num_blocks; b++) {
    size_t base = b * EVL_Q15_BLOCK;
    float big = 0.0f;
    for (i = 0; i < EVL_Q15_BLOCK; i++) {
      idx = base + i;
      if (idx < cols) {
        float v = x[idx];
        float av = v < 0.0f ? -v : v;
        if (av > big) big = av;
      }
    }
    if (big < 1e-20f) {
      x_bscales[b] = 0.0f;
      memset(x_q15 + base, 0, EVL_Q15_BLOCK * sizeof(short));
    } else {
      float inv = 32767.0f / big;
      x_bscales[b] = big / 32767.0f;
      for (i = 0; i < EVL_Q15_BLOCK; i++) {
        idx = base + i;
        if (idx < cols) {
          float s = x[idx] * inv;
          int q = (int)(s < 0.0f ? (s - 0.5f) : (s + 0.5f));
          if (q > 32767) q = 32767;
          else if (q < -32767) q = -32767;
          x_q15[base + i] = (short)q;
        } else {
          x_q15[base + i] = 0;
        }
      }
    }
  }
}

void evl_kernel_scalar_f32(const EvlMatvecTask *t) {
  size_t r = t->row_start, end = t->row_end, stride = t->stride, c;
  const signed char *w = t->w_rows;
  const float *x = t->x_f32, *sc = t->row_scales;
  float *y = t->y_out;

  for (; r + 3 < end; r += 4) {
    float s0 = 0.0f, s1 = 0.0f, s2 = 0.0f, s3 = 0.0f;
    const signed char *w0 = w + r * stride;
    const signed char *w1 = w0 + stride;
    const signed char *w2 = w1 + stride;
    const signed char *w3 = w2 + stride;
    for (c = 0; c < stride; c++) {
      float xc = x[c];
      s0 += (float)w0[c] * xc;
      s1 += (float)w1[c] * xc;
      s2 += (float)w2[c] * xc;
      s3 += (float)w3[c] * xc;
    }
    y[r]     = s0 * sc[r];
    y[r + 1] = s1 * sc[r + 1];
    y[r + 2] = s2 * sc[r + 2];
    y[r + 3] = s3 * sc[r + 3];
  }
  for (; r < end; r++) {
    float s0 = 0.0f;
    const signed char *w0 = w + r * stride;
    for (c = 0; c < stride; c++) s0 += (float)w0[c] * x[c];
    y[r] = s0 * sc[r];
  }
}

void evl_kernel_scalar_q15(const EvlMatvecTask *t) {
  size_t r, b, i;
  for (r = t->row_start; r < t->row_end; r++) {
    const signed char *wr = t->w_rows + r * t->stride;
    float row_acc = 0.0f;
    for (b = 0; b < t->num_blocks; b++) {
      size_t base = b * EVL_Q15_BLOCK;
      int blk_sum = 0;
      for (i = 0; i < EVL_Q15_BLOCK; i++) {
        blk_sum += (int)wr[base + i] * (int)t->x_q15[base + i];
      }
      row_acc += (float)blk_sum * t->x_bscales[b];
    }
    t->y_out[r] = row_acc * t->row_scales[r];
  }
}

/* ======================================================================
   2. RAW MACHINE-CODE BYTE BUFFER & PATCH HELPERS
   ====================================================================== */
typedef struct {
  unsigned char *buf;
  size_t len;
  size_t cap;
} EvlByteBuf;

static void bb_put(EvlByteBuf *b, unsigned char v) {
  if (b->len < b->cap) b->buf[b->len++] = v;
}
static void bb_bytes(EvlByteBuf *b, const unsigned char *p, size_t n) {
  size_t i;
  for (i = 0; i < n; i++) bb_put(b, p[i]);
}
static void bb_i32(EvlByteBuf *b, int v) {
  unsigned int u = (unsigned int)v;
  bb_put(b, (unsigned char)(u & 0xFFU));
  bb_put(b, (unsigned char)((u >> 8) & 0xFFU));
  bb_put(b, (unsigned char)((u >> 16) & 0xFFU));
  bb_put(b, (unsigned char)((u >> 24) & 0xFFU));
}
static void bb_patch_rel32(EvlByteBuf *b, size_t disp_off, size_t target_off) {
  int rel = (int)((long)target_off - (long)(disp_off + 4));
  unsigned int u = (unsigned int)rel;
  b->buf[disp_off + 0] = (unsigned char)(u & 0xFFU);
  b->buf[disp_off + 1] = (unsigned char)((u >> 8) & 0xFFU);
  b->buf[disp_off + 2] = (unsigned char)((u >> 16) & 0xFFU);
  b->buf[disp_off + 3] = (unsigned char)((u >> 24) & 0xFFU);
}

/* ======================================================================
   3. 64-BIT RAW x86-64 KERNEL EMITTERS (SSE2, SSE4.1, AVX2+FMA, AVX-512BW)
   ======================================================================
   Register Assignment inside 64-bit Kernels (100% ABI-safe across Win64 & SysV x64):
     Prolog normalizes task ptr -> RCX, saves RBX, RSI, RDI, R12, R13, R14, R15,
     and on Win64 saves XMM6..XMM15 onto 16-byte-aligned stack space.
     Task struct field offsets (64-bit):
       [rcx +  0] w_rows      -> R8  (base) / RSI (cur row 0 ptr)
       [rcx +  8] row_scales  -> R9
       [rcx + 16] x_q15       -> R10
       [rcx + 24] x_bscales   -> R11
       [rcx + 32] x_f32       -> R10 (in exact_f32 mode)
       [rcx + 40] y_out       -> R12
       [rcx + 48] stride      -> R13
       [rcx + 56] num_blocks  -> R14
       [rcx + 64] row_start   -> RBX (current row r)
       [rcx + 72] row_end     -> R15 */
#if (defined(_M_X64) || defined(__x86_64__))
#define EVL_JIT_X64 1

static void emit_x64_prolog(EvlByteBuf *b) {
#if !defined(_WIN32)
  /* SysV x64 passes task in RDI -> mov rcx, rdi (48 89 F9) */
  static const unsigned char sysv_norm[] = { 0x48, 0x89, 0xF9 };
  bb_bytes(b, sysv_norm, sizeof(sysv_norm));
#endif
  /* push rbx(53), rsi(56), rdi(57), r12(41 54), r13(41 55), r14(41 56), r15(41 57) -> 7 pushes (56 bytes + 8 ret = 64 aligned!) */
  {
    static const unsigned char pushes[] = { 0x53, 0x56, 0x57, 0x41, 0x54, 0x41, 0x55, 0x41, 0x56, 0x41, 0x57 };
    bb_bytes(b, pushes, sizeof(pushes));
  }
#if defined(_WIN32)
  /* sub rsp, 160 (48 81 EC A0 00 00 00) and save XMM6..XMM15 via movdqu [rsp + k*16], xmm(6+k) */
  {
    int k;
    static const unsigned char sub_rsp[] = { 0x48, 0x81, 0xEC, 0xA0, 0x00, 0x00, 0x00 };
    bb_bytes(b, sub_rsp, sizeof(sub_rsp));
    for (k = 0; k < 10; k++) {
      int reg = 6 + k;
      int disp = k * 16;
      bb_put(b, 0xF3);
      if (reg >= 8) bb_put(b, 0x44);
      bb_put(b, 0x0F); bb_put(b, 0x7F);
      bb_put(b, (unsigned char)(0x84 | ((reg & 7) << 3))); /* ModR/M disp32 + SIB [rsp] */
      bb_put(b, 0x24);
      bb_i32(b, disp);
    }
  }
#endif
  /* Load EvlMatvecTask fields from [rcx + offset]:
       4C 8B 01       mov r8,  [rcx]        (w_rows)
       4C 8B 49 08    mov r9,  [rcx + 8]    (row_scales)
       4C 8B 51 10    mov r10, [rcx + 16]   (x_q15)
       4C 8B 59 18    mov r11, [rcx + 24]   (x_bscales)
       4C 8B 61 28    mov r12, [rcx + 40]   (y_out)
       4C 8B 69 30    mov r13, [rcx + 48]   (stride)
       4C 8B 71 38    mov r14, [rcx + 56]   (num_blocks)
       48 8B 59 40    mov rbx, [rcx + 64]   (row_start -> r)
       4C 8B 79 48    mov r15, [rcx + 72]   (row_end) */
  {
    static const unsigned char loads[] = {
      0x4C, 0x8B, 0x01,
      0x4C, 0x8B, 0x49, 0x08,
      0x4C, 0x8B, 0x51, 0x10,
      0x4C, 0x8B, 0x59, 0x18,
      0x4C, 0x8B, 0x61, 0x28,
      0x4C, 0x8B, 0x69, 0x30,
      0x4C, 0x8B, 0x71, 0x38,
      0x48, 0x8B, 0x59, 0x40,
      0x4C, 0x8B, 0x79, 0x48
    };
    bb_bytes(b, loads, sizeof(loads));
  }
}

static void emit_x64_epilog(EvlByteBuf *b, int vzeroupper) {
  if (vzeroupper) {
    /* vzeroupper: C5 F8 77 (eliminates AVX->SSE transition stalls!) */
    bb_put(b, 0xC5); bb_put(b, 0xF8); bb_put(b, 0x77);
  }
#if defined(_WIN32)
  {
    int k;
    static const unsigned char add_rsp[] = { 0x48, 0x81, 0xC4, 0xA0, 0x00, 0x00, 0x00 };
    for (k = 0; k < 10; k++) {
      int reg = 6 + k;
      int disp = k * 16;
      bb_put(b, 0xF3);
      if (reg >= 8) bb_put(b, 0x44);
      bb_put(b, 0x0F); bb_put(b, 0x6F);
      bb_put(b, (unsigned char)(0x84 | ((reg & 7) << 3)));
      bb_put(b, 0x24);
      bb_i32(b, disp);
    }
    bb_bytes(b, add_rsp, sizeof(add_rsp));
  }
#endif
  {
    static const unsigned char pops_ret[] = { 0x41, 0x5F, 0x41, 0x5E, 0x41, 0x5D, 0x41, 0x5C, 0x5F, 0x5E, 0x5B, 0xC3 };
    bb_bytes(b, pops_ret, sizeof(pops_ret));
  }
}

/* Emit PREFETCHT0 (is_hot=1, /1) or PREFETCHNTA (is_hot=0, /0) at [reg_lo + disp32], where reg_lo in 0..7 (e.g. RSI=6, RDI=7, RDX=2) */
static void emit_prefetch_disp32(EvlByteBuf *b, int reg_lo, int is_hot, int disp) {
  unsigned char subop = is_hot ? 1 : 0; /* /1 = PREFETCHT0, /0 = PREFETCHNTA */
  bb_put(b, 0x0F);
  bb_put(b, 0x18);
  bb_put(b, (unsigned char)(0x80 | (subop << 3) | (reg_lo & 7)));
  bb_i32(b, disp);
}

/* ----------------------------------------------------------------------
   TIER 1 & TIER 2: RAW SSE2 (`use_sse41=0`) & RAW SSE4.1+SSSE3 (`use_sse41=1`) Q15
   Processes 64 columns/block using 128-bit XMM registers + patched PREFETCHT0/NTA!
   ---------------------------------------------------------------------- */
static size_t emit_x64_sse_q15(unsigned char *out, size_t cap, int use_sse41, int is_hot, int prefetch_dist) {
  EvlByteBuf b = { out, 0, cap };
  size_t lbl_row_loop, jge_done, lbl_blk_loop, jge_blk_done;
  int quarter;

  emit_x64_prolog(&b);

  /* rsi = w_rows + row_start * stride:
     48 89 D8          mov rax, rbx
     49 0F AF C5       imul rax, r13     (REX.WB=0x49: reg=rax(0), rm=r13(8+5))
     49 8D 34 00       lea rsi, [r8+rax] (REX.WB=0x49: base=r8(8+0), idx=rax(0)) */
  {
    static const unsigned char init_rsi_exact[] = { 0x48, 0x89, 0xD8, 0x49, 0x0F, 0xAF, 0xC5, 0x49, 0x8D, 0x34, 0x00 };
    bb_bytes(&b, init_rsi_exact, sizeof(init_rsi_exact));
  }

  lbl_row_loop = b.len;
  /* cmp rbx, r15 (4C 39 FB); jge done (0F 8D disp32) */
  bb_put(&b, 0x4C); bb_put(&b, 0x39); bb_put(&b, 0xFB);
  bb_put(&b, 0x0F); bb_put(&b, 0x8D); jge_done = b.len; bb_i32(&b, 0);

  /* xorps xmm6, xmm6 (0F 57 F6: float32 row accumulator lanes)
     xor eax, eax     (31 C0: block index b = 0)
     mov rdi, rsi     (48 89 F7: row weight cursor)
     mov rdx, r10     (4C 89 D2: x_q15 cursor) */
  {
    static const unsigned char row_init[] = { 0x0F, 0x57, 0xF6, 0x31, 0xC0, 0x48, 0x89, 0xF7, 0x4C, 0x89, 0xD2 };
    bb_bytes(&b, row_init, sizeof(row_init));
  }

  lbl_blk_loop = b.len;
  /* cmp rax, r14 (4C 39 F0); jge blk_done (0F 8D disp32) */
  bb_put(&b, 0x4C); bb_put(&b, 0x39); bb_put(&b, 0xF0);
  bb_put(&b, 0x0F); bb_put(&b, 0x8D); jge_blk_done = b.len; bb_i32(&b, 0);

  /* Runtime-patched cache-aware prefetch on [rdi + prefetch_dist] */
  emit_prefetch_disp32(&b, 7 /* RDI */, is_hot, prefetch_dist);

  /* pxor xmm5, xmm5 (66 0F EF ED: 4x int32 block accumulator) */
  bb_put(&b, 0x66); bb_put(&b, 0x0F); bb_put(&b, 0xEF); bb_put(&b, 0xED);

  /* Unroll 4 x 16 weights = 64 weights per block */
  for (quarter = 0; quarter < 4; quarter++) {
    int w_disp = quarter * 16;
    int x_disp = quarter * 32;
    /* Load x_q15[0..7] -> xmm0, x_q15[8..15] -> xmm1: movdqu xmm0, [rdx + x_disp]; movdqu xmm1, [rdx + x_disp + 16] */
    bb_put(&b, 0xF3); bb_put(&b, 0x0F); bb_put(&b, 0x6F); bb_put(&b, 0x82); bb_i32(&b, x_disp);
    bb_put(&b, 0xF3); bb_put(&b, 0x0F); bb_put(&b, 0x6F); bb_put(&b, 0x8A); bb_i32(&b, x_disp + 16);

    if (use_sse41) {
      /* SSE4.1 PMOVSXBW: 66 0F 38 20 /r (sign-extends 8 int8 bytes directly into 8 int16 lanes!)
         pmovsxbw xmm2, qword [rdi + w_disp]     -> 66 0F 38 20 97 disp32
         pmovsxbw xmm3, qword [rdi + w_disp + 8] -> 66 0F 38 20 9F disp32 */
      bb_put(&b, 0x66); bb_put(&b, 0x0F); bb_put(&b, 0x38); bb_put(&b, 0x20); bb_put(&b, 0x97); bb_i32(&b, w_disp);
      bb_put(&b, 0x66); bb_put(&b, 0x0F); bb_put(&b, 0x38); bb_put(&b, 0x20); bb_put(&b, 0x9F); bb_i32(&b, w_disp + 8);
    } else {
      /* Pure 2001 SSE2: movdqu xmm4, [rdi + w_disp] (F3 0F 6F A7 disp32),
         punpcklbw xmm2, xmm4 (66 0F 60 D4), psraw xmm2, 8 (66 0F 71 E2 08),
         punpckhbw xmm3, xmm4 (66 0F 68 DC), psraw xmm3, 8 (66 0F 71 E3 08) */
      static const unsigned char sse2_widen[] = {
        0x66, 0x0F, 0x60, 0xD4,  0x66, 0x0F, 0x71, 0xE2, 0x08,
        0x66, 0x0F, 0x68, 0xDC,  0x66, 0x0F, 0x71, 0xE3, 0x08
      };
      bb_put(&b, 0xF3); bb_put(&b, 0x0F); bb_put(&b, 0x6F); bb_put(&b, 0xA7); bb_i32(&b, w_disp);
      bb_bytes(&b, sse2_widen, sizeof(sse2_widen));
    }

    /* pmaddwd xmm2, xmm0 (66 0F F5 D0); pmaddwd xmm3, xmm1 (66 0F F5 D9);
       paddd xmm2, xmm3   (66 0F FE D3); paddd xmm5, xmm2   (66 0F FE EA) */
    {
      static const unsigned char madd_acc[] = {
        0x66, 0x0F, 0xF5, 0xD0,
        0x66, 0x0F, 0xF5, 0xD9,
        0x66, 0x0F, 0xFE, 0xD3,
        0x66, 0x0F, 0xFE, 0xEA
      };
      bb_bytes(&b, madd_acc, sizeof(madd_acc));
    }
  }

  /* Convert 4x int32 xmm5 -> float32 xmm5, multiply by broadcast x_bscales[rax], accumulate into xmm6:
     0F 5B ED             cvtdq2ps xmm5, xmm5
     F3 41 0F 10 04 83    movss xmm0, dword [r11 + rax*4]  (REX.B=0x41 -> base=r11, idx=rax, scale=4)
     0F C6 C0 00          shufps xmm0, xmm0, 0x00          (broadcast block scale to all 4 lanes)
     0F 59 E8             mulps xmm5, xmm0
     0F 58 F5             addps xmm6, xmm5
     48 83 C7 40          add rdi, 64
     48 81 C2 80 00 00 00 add rdx, 128
     48 FF C0             inc rax */
  {
    static const unsigned char blk_tail[] = {
      0x0F, 0x5B, 0xED,
      0xF3, 0x41, 0x0F, 0x10, 0x04, 0x83,
      0x0F, 0xC6, 0xC0, 0x00,
      0x0F, 0x59, 0xE8,
      0x0F, 0x58, 0xF5,
      0x48, 0x83, 0xC7, 0x40,
      0x48, 0x81, 0xC2, 0x80, 0x00, 0x00, 0x00,
      0x48, 0xFF, 0xC0
    };
    bb_bytes(&b, blk_tail, sizeof(blk_tail));
  }
  /* jmp lbl_blk_loop (E9 disp32) */
  bb_put(&b, 0xE9); bb_patch_rel32(&b, b.len, lbl_blk_loop); b.len += 4;

  bb_patch_rel32(&b, jge_blk_done, b.len);

  /* Horizontal sum of xmm6 (4 float lanes -> lane 0), multiply by row_scales[rbx], store y_out[rbx]:
     0F 28 C6             movaps xmm0, xmm6
     0F C6 C6 4E          shufps xmm0, xmm6, 0x4E  ([2,3,0,1])
     0F 58 F0             addps xmm6, xmm0
     0F 28 C6             movaps xmm0, xmm6
     0F C6 C6 B1          shufps xmm0, xmm6, 0xB1  ([1,0,3,2])
     0F 58 F0             addps xmm6, xmm0
     F3 41 0F 59 34 99    mulss xmm6, dword [r9 + rbx*4]   (REX.B=0x41 -> base=r9, idx=rbx)
     F3 41 0F 11 34 9C    movss dword [r12 + rbx*4], xmm6  (REX.B=0x41 + SIB 9C -> scale=4, idx=rbx(3), base=r12(4)!)
     4C 01 EE             add rsi, r13                     (rsi += stride)
     48 FF C3             inc rbx */
  {
    static const unsigned char row_tail[] = {
      0x0F, 0x28, 0xC6,
      0x0F, 0xC6, 0xC6, 0x4E,
      0x0F, 0x58, 0xF0,
      0x0F, 0x28, 0xC6,
      0x0F, 0xC6, 0xC6, 0xB1,
      0x0F, 0x58, 0xF0,
      0xF3, 0x41, 0x0F, 0x59, 0x34, 0x99,
      0xF3, 0x41, 0x0F, 0x11, 0x34, 0x9C,
      0x4C, 0x01, 0xEE,
      0x48, 0xFF, 0xC3
    };
    bb_bytes(&b, row_tail, sizeof(row_tail));
  }
  bb_put(&b, 0xE9); bb_patch_rel32(&b, b.len, lbl_row_loop); b.len += 4;

  bb_patch_rel32(&b, jge_done, b.len);
  emit_x64_epilog(&b, 0);
  return b.len;
}

/* ----------------------------------------------------------------------
   TIER 3: RAW AVX2 + FMA 4-ROW REGISTER-BLOCKED Q15 KERNEL (Gemini-Neon Style!)
   Processes 4 rows x 64 columns = 256 weights per block iteration in YMM0..YMM15!
   Register layout inside 4-row loop:
     YMM0..YMM3  : x_q15[0..63] loaded ONCE per block, reused across 4 weight rows!
     YMM4, YMM5  : scratch widened int16 weights & VPMADDWD products + block scale
     YMM8..YMM11 : 8-lane int32 per-block accumulators for row 0, 1, 2, 3
     YMM12..YMM15: 8-lane float32 running accumulators for row 0, 1, 2, 3 (FMA!)
   ---------------------------------------------------------------------- */
static void emit_avx2_hsum_store(EvlByteBuf *b, int ymm_src /* 8..15 */, int row_off) {
  /* Extract high 128 -> xmm0: VEX.256.66.0F3A.W0 19 /r 01  (vextractf128 xmm0, ymm_src, 1)
       Byte0=C4, Byte1=0x63 (R=0 since src>=8, X=1, B=1, map=3), Byte2=0x7D (W=0, vvvv=1111, L=1, pp=01),
       Op=0x19, ModRM=11|(ymm_src&7)<<3|0 (dest=xmm0 -> rm=0), imm8=0x01
     vaddps xmm0, xmm0, xmm_src_low:
       C4 C1 7C 58 C0+(src&7)  (Wait: 2-byte/3-byte VEX: src1=xmm0 -> vvvv=1111(7C), rm=xmm_src(>=8 -> B=0 -> C4 C1 7C 58 C0|(src&7)))
     vshufps xmm1, xmm0, xmm0, 0x4E : C5 F8 C6 C8 4E
     vaddps  xmm0, xmm0, xmm1       : C5 F8 58 C1
     vshufps xmm1, xmm0, xmm0, 0xB1 : C5 F8 C6 C8 B1
     vaddps  xmm0, xmm0, xmm1       : C5 F8 58 C1
     vmulss  xmm0, xmm0, dword [r9 + rbx*4 + row_off*4]  : C4 C1 7A 59 44 99 disp8
     vmovss  dword [r12 + rbx*4 + row_off*4], xmm0       : C4 C1 7A 11 44 9C disp8 */
  unsigned char rm = (unsigned char)(ymm_src & 7);
  unsigned char disp8 = (unsigned char)(row_off * 4);
  unsigned char seq[] = {
    0xC4, 0x63, 0x7D, 0x19, (unsigned char)(0xC0 | (rm << 3)), 0x01,
    0xC4, 0xC1, 0x78, 0x58, (unsigned char)(0xC0 | rm),
    0xC5, 0xF8, 0xC6, 0xC8, 0x4E,
    0xC5, 0xF8, 0x58, 0xC1,
    0xC5, 0xF8, 0xC6, 0xC8, 0xB1,
    0xC5, 0xF8, 0x58, 0xC1,
    0xC4, 0xC1, 0x7A, 0x59, 0x44, 0x99, disp8,
    0xC4, 0xC1, 0x7A, 0x11, 0x44, 0x9C, disp8
  };
  bb_bytes(b, seq, sizeof(seq));
}

static size_t emit_x64_avx2_q15(unsigned char *out, size_t cap, int is_hot, int prefetch_dist) {
  EvlByteBuf b = { out, 0, cap };
  size_t lbl_row4_loop, jg_row1_tail, lbl_blk4_loop, jge_blk4_done;
  size_t lbl_row1_loop, jge_all_done, lbl_blk1_loop, jge_blk1_done;
  int q, row;

  emit_x64_prolog(&b);

  /* rsi = w_rows + row_start * stride */
  {
    static const unsigned char init_rsi[] = { 0x48, 0x89, 0xD8, 0x49, 0x0F, 0xAF, 0xC5, 0x49, 0x8D, 0x34, 0x00 };
    bb_bytes(&b, init_rsi, sizeof(init_rsi));
  }

  /* ---- 4-ROW REGISTER-BLOCKED LOOP: while (rbx + 4 <= r15) ---- */
  lbl_row4_loop = b.len;
  /* lea rax, [rbx + 4] (48 8D 43 04); cmp rax, r15 (4C 39 F8); jg row1_tail (0F 8F disp32) */
  {
    static const unsigned char chk4[] = { 0x48, 0x8D, 0x43, 0x04, 0x4C, 0x39, 0xF8 };
    bb_bytes(&b, chk4, sizeof(chk4));
  }
  bb_put(&b, 0x0F); bb_put(&b, 0x8F); jg_row1_tail = b.len; bb_i32(&b, 0);

  /* Zero 4 float32 row accumulators ymm12..ymm15: vxorps ymm(12+k), ymm(12+k), ymm(12+k)
     3-byte VEX: C4 41 (vvvv=~reg<<3 | 1_00) 57 (C0 | (reg&7)*9) */
  for (row = 0; row < 4; row++) {
    int reg = 12 + row;
    unsigned char vvvv = (unsigned char)((~reg & 0xF) << 3) | 0x04;
    bb_put(&b, 0xC4); bb_put(&b, 0x41); bb_put(&b, vvvv); bb_put(&b, 0x57);
    bb_put(&b, (unsigned char)(0xC0 | ((reg & 7) << 3) | (reg & 7)));
  }

  /* Set up 4 row weight cursors:
       rdi = rsi            (row 0)
       rcx = rdi + r13      (row 1: 4C 8D 0C 2F -> Wait: base=rdi(7), idx=r13(5 -> X=0! REX=0x4A: W=1,X=1, lea rcx,[rdi+r13])
       Even simpler & crystal clear:
         48 89 F7    mov rdi, rsi
         48 89 F9    mov rcx, rdi ; 4C 01 E9 add rcx, r13
         49 89 C8    mov r8,  rcx ; 4D 01 E8 add r8,  r13   (r8 is free since rsi holds row base!)
         4C 89 C2    mov rdx, r8  ; 4C 01 EA add rdx, r13   (row 3 in rdx; block counter in rax!) */
  {
    static const unsigned char ptrs4[] = {
      0x48, 0x89, 0xF7,
      0x48, 0x89, 0xF9,  0x4C, 0x01, 0xE9,
      0x49, 0x89, 0xC8,  0x4D, 0x01, 0xE8,
      0x4C, 0x89, 0xC2,  0x4C, 0x01, 0xEA,
      0x31, 0xC0 /* xor eax, eax (b = 0) */
    };
    bb_bytes(&b, ptrs4, sizeof(ptrs4));
  }

  lbl_blk4_loop = b.len;
  /* cmp rax, r14 (4C 39 F0); jge blk4_done (0F 8D disp32) */
  bb_put(&b, 0x4C); bb_put(&b, 0x39); bb_put(&b, 0xF0);
  bb_put(&b, 0x0F); bb_put(&b, 0x8D); jge_blk4_done = b.len; bb_i32(&b, 0);

  /* Runtime-patched hybrid prefetch on all 4 rows!
       rdi (7), rcx (1), rdx (2), and [r8 + dist] (41 0F 18 80/88 disp32) */
  emit_prefetch_disp32(&b, 7 /* rdi */, is_hot, prefetch_dist);
  emit_prefetch_disp32(&b, 1 /* rcx */, is_hot, prefetch_dist);
  emit_prefetch_disp32(&b, 2 /* rdx */, is_hot, prefetch_dist);
  bb_put(&b, 0x41); emit_prefetch_disp32(&b, 0 /* r8 */, is_hot, prefetch_dist);

  /* Load 64 int16 activations x_q15[b*64 .. b*64+63] into YMM0..YMM3 ONCE for all 4 rows!
     Byte offset into x_q15 (R10) = rax * 128!
     Wait: SIB scale max is 8, so let's compute x_ptr in R8? No, R8 is row2! Push/compute or use vmovdqu via R10 cursor?
     Look! If we advance R10 by 128 per block and restore `sub r10, ...` OR even better: save `r10` in stack/keep `rax` as byte offset?
     Wait: if `rax` is block index `0..num_blocks-1`, `shl rax, 7`? Even simpler:
       Before `lbl_blk4_loop`, `push r10` (1 byte: `41 52`) and use `r10` directly as the `x_q15` pointer (`add r10, 128`), then `pop r10` (`41 5A`) after `lbl_blk4_loop`!
      Wait: we already emitted `lbl_blk4_loop` above—can we compute `[r10 + rax*...]` without touching `r10`?
     YES! Look: `shl rax, 7` at start of block, `shr rax, 7`? Even cleaner: we haven't locked anything—let's use `shl` in scratch `ymm`? No, we don't have a spare GPR, wait: `lea` with `rax`!
     If `rax` steps by `1` (`0..num_blocks-1`), let's load `[r11 + rax*4]` first into `ymm5` (`vbroadcastss ymm5, dword [r11 + rax*4]`!!), AND if `r10` is saved/restored around the block loop? Let's just `shl rax, 7` -> load `[r10 + rax + disp]` -> `shr rax, 7`! `48 C1 E0 07` (4 bytes) and `48 C1 E8 07` (4 bytes), ZERO stack touch! */
  {
    /* vbroadcastss ymm5, dword [r11 + rax*4]:
       VEX.256.66.0F38.W0 18 /r -> C4 C2 7D 18 2C 83 (R=1(ymm5), X=1(rax), B=0(r11), map=2, L=1, pp=01, ModRM=00_101_100(2C), SIB=10_000_011(83)) */
    static const unsigned char bcast_bscale[] = { 0xC4, 0xC2, 0x7D, 0x18, 0x2C, 0x83 };
    static const unsigned char shl_rax_7[]    = { 0x48, 0xC1, 0xE0, 0x07 };
    bb_bytes(&b, bcast_bscale, sizeof(bcast_bscale));
    bb_bytes(&b, shl_rax_7, sizeof(shl_rax_7));
  }

  /* Load YMM0..YMM3 from [r10 + rax + q*32]: vmovdqu ymm(q), [r10 + rax + q*32]
     VEX.256.F3.0F.WIG 6F /r -> C4 C1 7E 6F (ModRM=0x84 | q<<3) (SIB=0x02: scale=1, idx=rax(0), base=r10(2)) disp32 */
  for (q = 0; q < 4; q++) {
    bb_put(&b, 0xC4); bb_put(&b, 0xC1); bb_put(&b, 0x7E); bb_put(&b, 0x6F);
    bb_put(&b, (unsigned char)(0x84 | (q << 3)));
    bb_put(&b, 0x02);
    bb_i32(&b, q * 32);
  }
  /* shr rax, 7 (restore block index rax) */
  {
    static const unsigned char shr_rax_7[] = { 0x48, 0xC1, 0xE8, 0x07 };
    bb_bytes(&b, shr_rax_7, sizeof(shr_rax_7));
  }

  /* Zero int32 block accumulators YMM8..YMM11: vpxor ymm(8+r), ymm(8+r), ymm(8+r) */
  for (row = 0; row < 4; row++) {
    int reg = 8 + row;
    unsigned char vvvv = (unsigned char)((~reg & 0xF) << 3) | 0x05; /* L=1, pp=01 (66) */
    bb_put(&b, 0xC4); bb_put(&b, 0x41); bb_put(&b, vvvv); bb_put(&b, 0xEF);
    bb_put(&b, (unsigned char)(0xC0 | ((reg & 7) << 3) | (reg & 7)));
  }

  /* 4 quarters of 16 weights across all 4 rows (16 VPMOVSXBWs + 16 VPMADDWDs + 16 VPADDDs):
     Row base registers: row0 = rdi (B=1, rm=7), row1 = rcx (B=1, rm=1), row2 = r8 (B=0, rm=0), row3 = rdx (B=1, rm=2) */
  for (q = 0; q < 4; q++) {
    static const int row_rm[4]   = { 7, 1, 0, 2 };
    static const int row_is_r8[4]= { 0, 0, 1, 0 };
    int disp = q * 16;
    for (row = 0; row < 4; row++) {
      int acc = 8 + row; /* ymm8..ymm11 */
      /* vpmovsxbw ymm4, xmmword [row_reg + disp]:
         VEX.256.66.0F38.WIG 20 /r -> C4 (E2 if B=1 else C2) 7D 20 (0x80 | 4<<3 | rm) disp32 */
      bb_put(&b, 0xC4);
      bb_put(&b, (unsigned char)(row_is_r8[row] ? 0xC2 : 0xE2));
      bb_put(&b, 0x7D);
      bb_put(&b, 0x20);
      bb_put(&b, (unsigned char)(0x80 | (4 << 3) | row_rm[row]));
      bb_i32(&b, disp);

      /* vpmaddwd ymm4, ymm4, ymm(q): 2-byte VEX C5 (R=1 | ~4<<3 | L=1 | pp=01 -> 0xDD) F5 (0xC0 | 4<<3 | q) */
      bb_put(&b, 0xC5); bb_put(&b, 0xDD); bb_put(&b, 0xF5);
      bb_put(&b, (unsigned char)(0xC0 | (4 << 3) | q));

      /* vpaddd ymm(acc), ymm(acc), ymm4:
         2-byte VEX since B=1 (rm=ymm4)! R=0 (acc in 8..11), vvvv=~acc, L=1, pp=01:
         Byte1 = 0 | ((~acc & 0xF) << 3) | 0x05; Op = 0xFE; ModRM = 0xC0 | ((acc & 7) << 3) | 4 */
      bb_put(&b, 0xC5);
      bb_put(&b, (unsigned char)(((~acc & 0xF) << 3) | 0x05));
      bb_put(&b, 0xFE);
      bb_put(&b, (unsigned char)(0xC0 | ((acc & 7) << 3) | 4));
    }
  }

  /* Convert each row's int32 block sum (ymm8..11) -> float32 (ymm4) and FMA into ymm12..15 using ymm5 (block scale):
     vcvtdq2ps ymm4, ymm(8+row)       : C4 C1 7C 5B (0xE0 | row)   (R=1(ymm4), B=0(ymm8+row), L=1, pp=00)
     vfmadd231ps ymm(12+row), ymm4, ymm5:
       VEX.256.66.0F38.W0 B8 /r -> C4 62 5D B8 (0xE0 | ((row+4)<<3) | 5)
       Check: R=0(ymm12..15), X=1, B=1(ymm5) -> Byte1=0x62!
       Byte2: W=0, vvvv=~4=1011, L=1, pp=01 -> 0_1011_1_01 = 0x5D!
       ModRM: 11 | ((12+row)&7)<<3 | 5 = 0xC0 | ((4+row)<<3) | 5! */
  for (row = 0; row < 4; row++) {
    bb_put(&b, 0xC4); bb_put(&b, 0xC1); bb_put(&b, 0x7C); bb_put(&b, 0x5B);
    bb_put(&b, (unsigned char)(0xE0 | row));

    bb_put(&b, 0xC4); bb_put(&b, 0x62); bb_put(&b, 0x5D); bb_put(&b, 0xB8);
    bb_put(&b, (unsigned char)(0xC0 | ((4 + row) << 3) | 5));
  }

  /* Advance 4 row cursors by 64 and inc rax:
     48 83 C7 40 (add rdi, 64), 48 83 C1 40 (add rcx, 64), 49 83 C0 40 (add r8, 64), 48 83 C2 40 (add rdx, 64), 48 FF C0 (inc rax) */
  {
    static const unsigned char adv4[] = {
      0x48, 0x83, 0xC7, 0x40,
      0x48, 0x83, 0xC1, 0x40,
      0x49, 0x83, 0xC0, 0x40,
      0x48, 0x83, 0xC2, 0x40,
      0x48, 0xFF, 0xC0
    };
    bb_bytes(&b, adv4, sizeof(adv4));
  }
  bb_put(&b, 0xE9); bb_patch_rel32(&b, b.len, lbl_blk4_loop); b.len += 4;

  bb_patch_rel32(&b, jge_blk4_done, b.len);

  /* Horizontal sum & scale store for rows 0..3 from ymm12..ymm15 */
  for (row = 0; row < 4; row++) {
    emit_avx2_hsum_store(&b, 12 + row, row);
  }

  /* rsi += 4 * stride: lea rax, [r13*4] -> 49 8D 04 AD 00 00 00 00; add rsi, rax (48 01 C6); add rbx, 4 (48 83 C3 04) */
  {
    static const unsigned char next4[] = {
      0x4C, 0x89, 0xE8,       /* mov rax, r13 */
      0x48, 0xC1, 0xE0, 0x02, /* shl rax, 2   */
      0x48, 0x01, 0xC6,       /* add rsi, rax */
      0x48, 0x83, 0xC3, 0x04  /* add rbx, 4   */
    };
    bb_bytes(&b, next4, sizeof(next4));
  }
  bb_put(&b, 0xE9); bb_patch_rel32(&b, b.len, lbl_row4_loop); b.len += 4;

  /* ---- 1-ROW TAIL LOOP (for rows % 4 != 0) ---- */
  bb_patch_rel32(&b, jg_row1_tail, b.len);
  lbl_row1_loop = b.len;
  bb_put(&b, 0x4C); bb_put(&b, 0x39); bb_put(&b, 0xFB);
  bb_put(&b, 0x0F); bb_put(&b, 0x8D); jge_all_done = b.len; bb_i32(&b, 0);

  /* Zero ymm12, rdi = rsi, rdx = r10, rax = 0 */
  {
    static const unsigned char tail_init[] = {
      0xC4, 0x41, 0x1C, 0x57, 0xE4, /* vxorps ymm12, ymm12, ymm12 */
      0x48, 0x89, 0xF7,             /* mov rdi, rsi */
      0x4C, 0x89, 0xD2,             /* mov rdx, r10 */
      0x31, 0xC0                    /* xor eax, eax */
    };
    bb_bytes(&b, tail_init, sizeof(tail_init));
  }
  lbl_blk1_loop = b.len;
  bb_put(&b, 0x4C); bb_put(&b, 0x39); bb_put(&b, 0xF0);
  bb_put(&b, 0x0F); bb_put(&b, 0x8D); jge_blk1_done = b.len; bb_i32(&b, 0);

  emit_prefetch_disp32(&b, 7 /* rdi */, is_hot, prefetch_dist);
  /* vpxor ymm8, ymm8, ymm8 (C4 41 3D EF C0) */
  {
    static const unsigned char zero_y8[] = { 0xC4, 0x41, 0x3D, 0xEF, 0xC0 };
    bb_bytes(&b, zero_y8, sizeof(zero_y8));
  }
  for (q = 0; q < 4; q++) {
    /* vmovdqu ymm0, [rdx + q*32] (C5 FE 6F 82 disp32)
       vpmovsxbw ymm4, [rdi + q*16] (C4 E2 7D 20 A7 disp32)
       vpmaddwd ymm4, ymm4, ymm0 (C5 DD F5 E0)
       vpaddd ymm8, ymm8, ymm4 (C5 3D FE C4) */
    bb_put(&b, 0xC5); bb_put(&b, 0xFE); bb_put(&b, 0x6F); bb_put(&b, 0x82); bb_i32(&b, q * 32);
    bb_put(&b, 0xC4); bb_put(&b, 0xE2); bb_put(&b, 0x7D); bb_put(&b, 0x20); bb_put(&b, 0xA7); bb_i32(&b, q * 16);
    bb_put(&b, 0xC5); bb_put(&b, 0xDD); bb_put(&b, 0xF5); bb_put(&b, 0xE0);
    bb_put(&b, 0xC5); bb_put(&b, 0x3D); bb_put(&b, 0xFE); bb_put(&b, 0xC4);
  }
  /* vbroadcastss ymm5, [r11 + rax*4]; vcvtdq2ps ymm4, ymm8; vfmadd231ps ymm12, ymm4, ymm5; add rdi,64; add rdx,128; inc rax */
  {
    static const unsigned char blk1_tail[] = {
      0xC4, 0xC2, 0x7D, 0x18, 0x2C, 0x83,
      0xC4, 0xC1, 0x7C, 0x5B, 0xE0,
      0xC4, 0x62, 0x5D, 0xB8, 0xE5,
      0x48, 0x83, 0xC7, 0x40,
      0x48, 0x81, 0xC2, 0x80, 0x00, 0x00, 0x00,
      0x48, 0xFF, 0xC0
    };
    bb_bytes(&b, blk1_tail, sizeof(blk1_tail));
  }
  bb_put(&b, 0xE9); bb_patch_rel32(&b, b.len, lbl_blk1_loop); b.len += 4;

  bb_patch_rel32(&b, jge_blk1_done, b.len);
  emit_avx2_hsum_store(&b, 12, 0);
  /* add rsi, r13 (4C 01 EE); inc rbx (48 FF C3) */
  bb_put(&b, 0x4C); bb_put(&b, 0x01); bb_put(&b, 0xEE);
  bb_put(&b, 0x48); bb_put(&b, 0xFF); bb_put(&b, 0xC3);
  bb_put(&b, 0xE9); bb_patch_rel32(&b, b.len, lbl_row1_loop); b.len += 4;

  bb_patch_rel32(&b, jge_all_done, b.len);
  emit_x64_epilog(&b, 1);
  return b.len;
}

/* ----------------------------------------------------------------------
   TIER 3 EXACT FP32 TWIN: RAW AVX2 + FMA EXACT IEEE-754 FLOAT32 (`--exact-f32`)
   Sign-extends 8 int8 weights -> 8 int32 -> 8 float32 -> VFMADD231PS across 4 rows!
   ---------------------------------------------------------------------- */
static size_t emit_x64_avx2_f32(unsigned char *out, size_t cap, int is_hot, int prefetch_dist) {
  EvlByteBuf b = { out, 0, cap };
  size_t lbl_row_loop, jge_done, lbl_blk_loop, jge_blk_done;
  int oct;

  emit_x64_prolog(&b);
  /* Load x_f32 [rcx + 32] into R10 (overriding x_q15): 4C 8B 51 20 */
  bb_put(&b, 0x4C); bb_put(&b, 0x8B); bb_put(&b, 0x51); bb_put(&b, 0x20);
  /* rsi = w_rows + row_start * stride */
  {
    static const unsigned char init_rsi[] = { 0x48, 0x89, 0xD8, 0x49, 0x0F, 0xAF, 0xC5, 0x49, 0x8D, 0x34, 0x00 };
    bb_bytes(&b, init_rsi, sizeof(init_rsi));
  }

  lbl_row_loop = b.len;
  bb_put(&b, 0x4C); bb_put(&b, 0x39); bb_put(&b, 0xFB);
  bb_put(&b, 0x0F); bb_put(&b, 0x8D); jge_done = b.len; bb_i32(&b, 0);

  /* vxorps ymm12, ymm12, ymm12; mov rdi, rsi; mov rdx, r10; xor eax, eax */
  {
    static const unsigned char r_init[] = {
      0xC4, 0x41, 0x1C, 0x57, 0xE4,
      0x48, 0x89, 0xF7,
      0x4C, 0x89, 0xD2,
      0x31, 0xC0
    };
    bb_bytes(&b, r_init, sizeof(r_init));
  }
  lbl_blk_loop = b.len;
  bb_put(&b, 0x4C); bb_put(&b, 0x39); bb_put(&b, 0xF0);
  bb_put(&b, 0x0F); bb_put(&b, 0x8D); jge_blk_done = b.len; bb_i32(&b, 0);

  emit_prefetch_disp32(&b, 7 /* rdi */, is_hot, prefetch_dist);

  /* 8 x 8 = 64 float32 FMA ops per block:
     vmovups ymm0, [rdx + oct*32]       : C5 FC 10 82 disp32
     vpmovsxbd ymm4, qword [rdi + oct*8]: C4 E2 7D 21 A7 disp32
     vcvtdq2ps ymm4, ymm4               : C5 FC 5B E4
     vfmadd231ps ymm12, ymm4, ymm0      : C4 62 5D B8 E0 */
  for (oct = 0; oct < 8; oct++) {
    bb_put(&b, 0xC5); bb_put(&b, 0xFC); bb_put(&b, 0x10); bb_put(&b, 0x82); bb_i32(&b, oct * 32);
    bb_put(&b, 0xC4); bb_put(&b, 0xE2); bb_put(&b, 0x7D); bb_put(&b, 0x21); bb_put(&b, 0xA7); bb_i32(&b, oct * 8);
    bb_put(&b, 0xC5); bb_put(&b, 0xFC); bb_put(&b, 0x5B); bb_put(&b, 0xE4);
    bb_put(&b, 0xC4); bb_put(&b, 0x62); bb_put(&b, 0x5D); bb_put(&b, 0xB8); bb_put(&b, 0xE0);
  }
  /* add rdi, 64; add rdx, 256; inc rax */
  {
    static const unsigned char step64[] = {
      0x48, 0x83, 0xC7, 0x40,
      0x48, 0x81, 0xC2, 0x00, 0x01, 0x00, 0x00,
      0x48, 0xFF, 0xC0
    };
    bb_bytes(&b, step64, sizeof(step64));
  }
  bb_put(&b, 0xE9); bb_patch_rel32(&b, b.len, lbl_blk_loop); b.len += 4;

  bb_patch_rel32(&b, jge_blk_done, b.len);
  emit_avx2_hsum_store(&b, 12, 0);
  bb_put(&b, 0x4C); bb_put(&b, 0x01); bb_put(&b, 0xEE);
  bb_put(&b, 0x48); bb_put(&b, 0xFF); bb_put(&b, 0xC3);
  bb_put(&b, 0xE9); bb_patch_rel32(&b, b.len, lbl_row_loop); b.len += 4;

  bb_patch_rel32(&b, jge_done, b.len);
  emit_x64_epilog(&b, 1);
  return b.len;
}

/* ----------------------------------------------------------------------
   TIER 4: RAW EVEX AVX-512BW 512-BIT ZMM Q15 KERNEL (Zen 4/5 Ryzen 7000/9000 & Xeon/Core)
   Processes 32 weights per single VPMADDWD ZMM instruction (only 2 instructions per 64-byte line!)
   across 4 rows simultaneously!
   ---------------------------------------------------------------------- */
static void emit_avx512_hsum_store(EvlByteBuf *b, int zmm_src /* 12..15 */, int row_off) {
  /* Fold ZMM (512-bit) -> YMM (256-bit) via vextractf32x8 ymm0, zmm_src, 1:
       EVEX.512.66.0F3A.W0 19 /r 01:
         62 (P0: R=0(zmm12..15), X=1, B=1, R'=1 -> 0x73!) (P1: W=0, vvvv=1111, 1, pp=01 -> 0x7D)
         (P2: z=0, L'L=10(512-bit), b=0, V'=1, aaa=000 -> 0x48)
         Op=0x19, ModRM=11 | ((zmm_src&7)<<3) | 0 (dest=ymm0 -> rm=0), imm8=0x01
     vaddps ymm0, ymm0, ymm(zmm_src):
       C4 C1 7C 58 (0xC0 | (zmm_src & 7))
     Now ymm0 has 8 floats -> fold 256->128->scalar & store! */
  unsigned char rm = (unsigned char)(zmm_src & 7);
  unsigned char disp8 = (unsigned char)(row_off * 4);
  unsigned char seq[] = {
    0x62, 0x73, 0x7D, 0x48, 0x19, (unsigned char)(0xC0 | (rm << 3)), 0x01,
    0xC4, 0xC1, 0x7C, 0x58, (unsigned char)(0xC0 | rm),
    /* vextractf128 xmm1, ymm0, 1 (C4 E3 7D 19 C1 01); vaddps xmm0, xmm0, xmm1 (C5 F8 58 C1) */
    0xC4, 0xE3, 0x7D, 0x19, 0xC1, 0x01,
    0xC5, 0xF8, 0x58, 0xC1,
    0xC5, 0xF8, 0xC6, 0xC8, 0x4E,
    0xC5, 0xF8, 0x58, 0xC1,
    0xC5, 0xF8, 0xC6, 0xC8, 0xB1,
    0xC5, 0xF8, 0x58, 0xC1,
    0xC4, 0xC1, 0x7A, 0x59, 0x44, 0x99, disp8,
    0xC4, 0xC1, 0x7A, 0x11, 0x44, 0x9C, disp8
  };
  bb_bytes(b, seq, sizeof(seq));
}

static size_t emit_x64_avx512bw_q15(unsigned char *out, size_t cap, int is_hot, int prefetch_dist) {
  EvlByteBuf b = { out, 0, cap };
  size_t lbl_row4_loop, jg_tail, lbl_blk4_loop, jge_blk4_done;
  size_t lbl_row1_loop, jge_done, lbl_blk1_loop, jge_blk1_done;
  int half, row;

  emit_x64_prolog(&b);
  {
    static const unsigned char init_rsi[] = { 0x48, 0x89, 0xD8, 0x49, 0x0F, 0xAF, 0xC5, 0x49, 0x8D, 0x34, 0x00 };
    bb_bytes(&b, init_rsi, sizeof(init_rsi));
  }

  lbl_row4_loop = b.len;
  {
    static const unsigned char chk4[] = { 0x48, 0x8D, 0x43, 0x04, 0x4C, 0x39, 0xF8 };
    bb_bytes(&b, chk4, sizeof(chk4));
  }
  bb_put(&b, 0x0F); bb_put(&b, 0x8F); jg_tail = b.len; bb_i32(&b, 0);

  /* Zero ZMM12..ZMM15 (writing YMM12..YMM15 with VEX vxorps automatically zeroes upper 256 bits of ZMM12..15!) */
  for (row = 0; row < 4; row++) {
    int reg = 12 + row;
    unsigned char vvvv = (unsigned char)((~reg & 0xF) << 3) | 0x04;
    bb_put(&b, 0xC4); bb_put(&b, 0x41); bb_put(&b, vvvv); bb_put(&b, 0x57);
    bb_put(&b, (unsigned char)(0xC0 | ((reg & 7) << 3) | (reg & 7)));
  }

  {
    static const unsigned char ptrs4[] = {
      0x48, 0x89, 0xF7,
      0x48, 0x89, 0xF9,  0x4C, 0x01, 0xE9,
      0x49, 0x89, 0xC8,  0x4D, 0x01, 0xE8,
      0x4C, 0x89, 0xC2,  0x4C, 0x01, 0xEA,
      0x31, 0xC0
    };
    bb_bytes(&b, ptrs4, sizeof(ptrs4));
  }

  lbl_blk4_loop = b.len;
  bb_put(&b, 0x4C); bb_put(&b, 0x39); bb_put(&b, 0xF0);
  bb_put(&b, 0x0F); bb_put(&b, 0x8D); jge_blk4_done = b.len; bb_i32(&b, 0);

  emit_prefetch_disp32(&b, 7, is_hot, prefetch_dist);
  emit_prefetch_disp32(&b, 1, is_hot, prefetch_dist);
  emit_prefetch_disp32(&b, 2, is_hot, prefetch_dist);
  bb_put(&b, 0x41); emit_prefetch_disp32(&b, 0, is_hot, prefetch_dist);

  /* Broadcast x_bscales[rax] to ZMM5: vbroadcastss zmm5, dword [r11 + rax*4]
     EVEX.512.66.0F38.W0 18 /r:
       62 (P0: R=1, X=1(rax), B=0(r11), R'=1 -> 0xD2) (P1: W=0, vvvv=1111, 1, pp=01 -> 0x7D)
       (P2: L'L=10(512), V'=1 -> 0x48) 18 2C 83 */
  {
    static const unsigned char bcast_z5[] = { 0x62, 0xD2, 0x7D, 0x48, 0x18, 0x2C, 0x83 };
    static const unsigned char shl7[]     = { 0x48, 0xC1, 0xE0, 0x07 };
    bb_bytes(&b, bcast_z5, sizeof(bcast_z5));
    bb_bytes(&b, shl7, sizeof(shl7));
  }

  /* Load 64 int16 activations into JUST TWO 512-bit registers ZMM0 & ZMM1:
     vmovdqu64 zmm(h), [r10 + rax + h*64]:
       EVEX.512.F3.0F.W1 6F /r -> 62 D1 FE 48 6F (0x84 | h<<3) 02 disp32 */
  for (half = 0; half < 2; half++) {
    bb_put(&b, 0x62); bb_put(&b, 0xD1); bb_put(&b, 0xFE); bb_put(&b, 0x48); bb_put(&b, 0x6F);
    bb_put(&b, (unsigned char)(0x84 | (half << 3)));
    bb_put(&b, 0x02);
    bb_i32(&b, half * 64);
  }
  {
    static const unsigned char shr7[] = { 0x48, 0xC1, 0xE8, 0x07 };
    bb_bytes(&b, shr7, sizeof(shr7));
  }

  /* Zero ZMM8..ZMM11 via YMM8..YMM11 vpxor */
  for (row = 0; row < 4; row++) {
    int reg = 8 + row;
    unsigned char vvvv = (unsigned char)((~reg & 0xF) << 3) | 0x05;
    bb_put(&b, 0xC4); bb_put(&b, 0x41); bb_put(&b, vvvv); bb_put(&b, 0xEF);
    bb_put(&b, (unsigned char)(0xC0 | ((reg & 7) << 3) | (reg & 7)));
  }

  /* 2 halves x 32 weights = 64 weights per row! */
  for (half = 0; half < 2; half++) {
    static const int row_rm[4]   = { 7, 1, 0, 2 };
    static const int row_is_r8[4]= { 0, 0, 1, 0 };
    int disp = half * 32;
    for (row = 0; row < 4; row++) {
      int acc = 8 + row;
      /* vpmovsxbw zmm4, ymmword [row_reg + disp] (AVX-512BW):
         EVEX.512.66.0F38.WIG 20 /r -> 62 (F2 if B=1 else D2) 7D 48 20 (0x80 | 4<<3 | rm) disp32 */
      bb_put(&b, 0x62);
      bb_put(&b, (unsigned char)(row_is_r8[row] ? 0xD2 : 0xF2));
      bb_put(&b, 0x7D); bb_put(&b, 0x48); bb_put(&b, 0x20);
      bb_put(&b, (unsigned char)(0x80 | (4 << 3) | row_rm[row]));
      bb_i32(&b, disp);

      /* vpmaddwd zmm4, zmm4, zmm(half) (AVX-512BW):
         EVEX.512.66.0F.WIG F5 /r -> 62 F1 (W=0,vvvv=~4=1011,1,pp=01 -> 0x5D) 48 F5 (0xE0 | half) */
      bb_put(&b, 0x62); bb_put(&b, 0xF1); bb_put(&b, 0x5D); bb_put(&b, 0x48); bb_put(&b, 0xF5);
      bb_put(&b, (unsigned char)(0xE0 | half));

      /* vpaddd zmm(acc), zmm(acc), zmm4 (AVX-512F):
         EVEX.512.66.0F.W0 FE /r -> 62 71 (((~acc&0xF)<<3)|0x05) 48 FE (0xC0 | ((acc&7)<<3) | 4) */
      bb_put(&b, 0x62); bb_put(&b, 0x71);
      bb_put(&b, (unsigned char)(((~acc & 0xF) << 3) | 0x05));
      bb_put(&b, 0x48); bb_put(&b, 0xFE);
      bb_put(&b, (unsigned char)(0xC0 | ((acc & 7) << 3) | 4));
    }
  }

  /* Convert zmm8..11 -> float32 zmm4 and FMA into zmm12..15:
     vcvtdq2ps zmm4, zmm(8+row)        : 62 D1 7C 48 5B (0xE0 | row)
     vfmadd231ps zmm(12+row), zmm4, zmm5: 62 72 5D 48 B8 (0xC0 | ((4+row)<<3) | 5) */
  for (row = 0; row < 4; row++) {
    bb_put(&b, 0x62); bb_put(&b, 0xD1); bb_put(&b, 0x7C); bb_put(&b, 0x48); bb_put(&b, 0x5B);
    bb_put(&b, (unsigned char)(0xE0 | row));

    bb_put(&b, 0x62); bb_put(&b, 0x72); bb_put(&b, 0x5D); bb_put(&b, 0x48); bb_put(&b, 0xB8);
    bb_put(&b, (unsigned char)(0xC0 | ((4 + row) << 3) | 5));
  }

  {
    static const unsigned char adv4[] = {
      0x48, 0x83, 0xC7, 0x40,
      0x48, 0x83, 0xC1, 0x40,
      0x49, 0x83, 0xC0, 0x40,
      0x48, 0x83, 0xC2, 0x40,
      0x48, 0xFF, 0xC0
    };
    bb_bytes(&b, adv4, sizeof(adv4));
  }
  bb_put(&b, 0xE9); bb_patch_rel32(&b, b.len, lbl_blk4_loop); b.len += 4;

  bb_patch_rel32(&b, jge_blk4_done, b.len);
  for (row = 0; row < 4; row++) {
    emit_avx512_hsum_store(&b, 12 + row, row);
  }
  {
    static const unsigned char next4[] = {
      0x4C, 0x89, 0xE8,       /* mov rax, r13 */
      0x48, 0xC1, 0xE0, 0x02, /* shl rax, 2   */
      0x48, 0x01, 0xC6,       /* add rsi, rax */
      0x48, 0x83, 0xC3, 0x04  /* add rbx, 4   */
    };
    bb_bytes(&b, next4, sizeof(next4));
  }
  bb_put(&b, 0xE9); bb_patch_rel32(&b, b.len, lbl_row4_loop); b.len += 4;

  /* 1-row tail using ZMM */
  bb_patch_rel32(&b, jg_tail, b.len);
  lbl_row1_loop = b.len;
  bb_put(&b, 0x4C); bb_put(&b, 0x39); bb_put(&b, 0xFB);
  bb_put(&b, 0x0F); bb_put(&b, 0x8D); jge_done = b.len; bb_i32(&b, 0);
  {
    static const unsigned char tail_init[] = {
      0xC4, 0x41, 0x1C, 0x57, 0xE4,
      0x48, 0x89, 0xF7,
      0x4C, 0x89, 0xD2,
      0x31, 0xC0
    };
    bb_bytes(&b, tail_init, sizeof(tail_init));
  }
  lbl_blk1_loop = b.len;
  bb_put(&b, 0x4C); bb_put(&b, 0x39); bb_put(&b, 0xF0);
  bb_put(&b, 0x0F); bb_put(&b, 0x8D); jge_blk1_done = b.len; bb_i32(&b, 0);
  emit_prefetch_disp32(&b, 7, is_hot, prefetch_dist);
  {
    static const unsigned char zero_y8[] = { 0xC4, 0x41, 0x3D, 0xEF, 0xC0 };
    bb_bytes(&b, zero_y8, sizeof(zero_y8));
  }
  for (half = 0; half < 2; half++) {
    /* vmovdqu64 zmm0, [rdx + half*64] (62 F1 FE 48 6F 82 disp32)
       vpmovsxbw zmm4, [rdi + half*32] (62 F2 7D 48 20 A7 disp32)
       vpmaddwd  zmm4, zmm4, zmm0      (62 F1 5D 48 F5 E0)
       vpaddd    zmm8, zmm8, zmm4      (62 71 3D 48 FE C4) */
    bb_put(&b, 0x62); bb_put(&b, 0xF1); bb_put(&b, 0xFE); bb_put(&b, 0x48); bb_put(&b, 0x6F); bb_put(&b, 0x82); bb_i32(&b, half * 64);
    bb_put(&b, 0x62); bb_put(&b, 0xF2); bb_put(&b, 0x7D); bb_put(&b, 0x48); bb_put(&b, 0x20); bb_put(&b, 0xA7); bb_i32(&b, half * 32);
    bb_put(&b, 0x62); bb_put(&b, 0xF1); bb_put(&b, 0x5D); bb_put(&b, 0x48); bb_put(&b, 0xF5); bb_put(&b, 0xE0);
    bb_put(&b, 0x62); bb_put(&b, 0x71); bb_put(&b, 0x3D); bb_put(&b, 0x48); bb_put(&b, 0xFE); bb_put(&b, 0xC4);
  }
  {
    static const unsigned char blk1_tail[] = {
      0x62, 0xD2, 0x7D, 0x48, 0x18, 0x2C, 0x83,
      0x62, 0xD1, 0x7C, 0x48, 0x5B, 0xE0,
      0x62, 0x72, 0x5D, 0x48, 0xB8, 0xE5,
      0x48, 0x83, 0xC7, 0x40,
      0x48, 0x81, 0xC2, 0x80, 0x00, 0x00, 0x00,
      0x48, 0xFF, 0xC0
    };
    bb_bytes(&b, blk1_tail, sizeof(blk1_tail));
  }
  bb_put(&b, 0xE9); bb_patch_rel32(&b, b.len, lbl_blk1_loop); b.len += 4;

  bb_patch_rel32(&b, jge_blk1_done, b.len);
  emit_avx512_hsum_store(&b, 12, 0);
  bb_put(&b, 0x4C); bb_put(&b, 0x01); bb_put(&b, 0xEE);
  bb_put(&b, 0x48); bb_put(&b, 0xFF); bb_put(&b, 0xC3);
  bb_put(&b, 0xE9); bb_patch_rel32(&b, b.len, lbl_row1_loop); b.len += 4;

  bb_patch_rel32(&b, jge_done, b.len);
  emit_x64_epilog(&b, 1);
  return b.len;
}

#elif (defined(_M_IX86) || defined(__i386__))
#define EVL_JIT_X86_32 1
/* 32-bit Windows XP / Pentium 4 / Core Duo raw SSE2 machine-code emitter!
   32-bit cdecl EvlMatvecTask layout (4-byte pointers & size_t):
     [ecx +  0] w_rows
     [ecx +  4] row_scales
     [ecx +  8] x_q15
     [ecx + 12] x_bscales
     [ecx + 16] x_f32
     [ecx + 20] y_out
     [ecx + 24] stride
     [ecx + 28] num_blocks
     [ecx + 32] row_start
     [ecx + 36] row_end */
static size_t emit_x86_32_sse2_q15(unsigned char *out, size_t cap, int is_hot, int prefetch_dist) {
  EvlByteBuf b = { out, 0, cap };
  size_t lbl_row, jge_done, lbl_blk, jge_blk_done;
  int q;
  /* push ebp(55); mov ebp,esp(89 E5); push ebx(53); push esi(56); push edi(57)
     mov ecx, [ebp+8] (8B 4D 08: task ptr)
     mov ebx, [ecx+32] (8B 59 20: row_start -> r)
     mov eax, ebx      (89 D8)
     imul eax, [ecx+24](0F AF 41 18: r * stride)
     add eax, [ecx+0]  (03 01: + w_rows)
     mov esi, eax      (89 C6: row weight base) */
  static const unsigned char prolog32[] = {
    0x55, 0x89, 0xE5, 0x53, 0x56, 0x57,
    0x8B, 0x4D, 0x08,
    0x8B, 0x59, 0x20,
    0x89, 0xD8,
    0x0F, 0xAF, 0x41, 0x18,
    0x03, 0x01,
    0x89, 0xC6
  };
  bb_bytes(&b, prolog32, sizeof(prolog32));

  lbl_row = b.len;
  /* cmp ebx, [ecx+36] (3B 59 24); jge done */
  bb_put(&b, 0x3B); bb_put(&b, 0x59); bb_put(&b, 0x24);
  bb_put(&b, 0x0F); bb_put(&b, 0x8D); jge_done = b.len; bb_i32(&b, 0);

  /* xorps xmm6, xmm6; xor eax, eax (b=0); mov edi, esi; mov edx, [ecx+8] (x_q15) */
  {
    static const unsigned char r_init[] = { 0x0F, 0x57, 0xF6, 0x31, 0xC0, 0x89, 0xF7, 0x8B, 0x51, 0x08 };
    bb_bytes(&b, r_init, sizeof(r_init));
  }
  lbl_blk = b.len;
  /* cmp eax, [ecx+28] (3B 41 1C); jge blk_done */
  bb_put(&b, 0x3B); bb_put(&b, 0x41); bb_put(&b, 0x1C);
  bb_put(&b, 0x0F); bb_put(&b, 0x8D); jge_blk_done = b.len; bb_i32(&b, 0);

  /* prefetch [edi + dist] */
  bb_put(&b, 0x0F); bb_put(&b, 0x18); bb_put(&b, (unsigned char)(0x87 | ((is_hot ? 1 : 0) << 3))); bb_i32(&b, prefetch_dist);
  /* pxor xmm5, xmm5 */
  bb_put(&b, 0x66); bb_put(&b, 0x0F); bb_put(&b, 0xEF); bb_put(&b, 0xED);

  for (q = 0; q < 4; q++) {
    static const unsigned char widen_madd[] = {
      0x66, 0x0F, 0x60, 0xD4,  0x66, 0x0F, 0x71, 0xE2, 0x08,
      0x66, 0x0F, 0x68, 0xDC,  0x66, 0x0F, 0x71, 0xE3, 0x08,
      0x66, 0x0F, 0xF5, 0xD0,  0x66, 0x0F, 0xF5, 0xD9,
      0x66, 0x0F, 0xFE, 0xD3,  0x66, 0x0F, 0xFE, 0xEA
    };
    bb_put(&b, 0xF3); bb_put(&b, 0x0F); bb_put(&b, 0x6F); bb_put(&b, 0x82); bb_i32(&b, q * 32);
    bb_put(&b, 0xF3); bb_put(&b, 0x0F); bb_put(&b, 0x6F); bb_put(&b, 0x8A); bb_i32(&b, q * 32 + 16);
    bb_put(&b, 0xF3); bb_put(&b, 0x0F); bb_put(&b, 0x6F); bb_put(&b, 0xA7); bb_i32(&b, q * 16);
    bb_bytes(&b, widen_madd, sizeof(widen_madd));
  }
  /* cvtdq2ps xmm5, xmm5; push edx(52); mov edx, [ecx+12](x_bscales); movss xmm0, [edx+eax*4](F3 0F 10 04 82); pop edx(5A);
     shufps xmm0,xmm0,0; mulps xmm5,xmm0; addps xmm6,xmm5; add edi,64; add edx,128; inc eax */
  {
    static const unsigned char b_tail[] = {
      0x0F, 0x5B, 0xED,
      0x52, 0x8B, 0x51, 0x0C, 0xF3, 0x0F, 0x10, 0x04, 0x82, 0x5A,
      0x0F, 0xC6, 0xC0, 0x00, 0x0F, 0x59, 0xE8, 0x0F, 0x58, 0xF5,
      0x83, 0xC7, 0x40, 0x81, 0xC2, 0x80, 0x00, 0x00, 0x00, 0x40
    };
    bb_bytes(&b, b_tail, sizeof(b_tail));
  }
  bb_put(&b, 0xE9); bb_patch_rel32(&b, b.len, lbl_blk); b.len += 4;

  bb_patch_rel32(&b, jge_blk_done, b.len);
  /* hsum xmm6 -> mulss by row_scales[ebx] -> store y_out[ebx] -> esi += stride -> inc ebx */
  {
    static const unsigned char r_tail[] = {
      0x0F, 0x28, 0xC6, 0x0F, 0xC6, 0xC6, 0x4E, 0x0F, 0x58, 0xF0,
      0x0F, 0x28, 0xC6, 0x0F, 0xC6, 0xC6, 0xB1, 0x0F, 0x58, 0xF0,
      0x8B, 0x51, 0x04, 0xF3, 0x0F, 0x59, 0x34, 0x9A,
      0x8B, 0x51, 0x14, 0xF3, 0x0F, 0x11, 0x34, 0x9A,
      0x03, 0x71, 0x18, 0x43
    };
    bb_bytes(&b, r_tail, sizeof(r_tail));
  }
  bb_put(&b, 0xE9); bb_patch_rel32(&b, b.len, lbl_row); b.len += 4;

  bb_patch_rel32(&b, jge_done, b.len);
  {
    static const unsigned char epilog32[] = { 0x5F, 0x5E, 0x5B, 0x5D, 0xC3 };
    bb_bytes(&b, epilog32, sizeof(epilog32));
  }
  return b.len;
}
#endif

/* ======================================================================
   4. W^X PAGE ALLOCATION, LOCKING & STARTUP HARDWARE CANARY GATE
   ====================================================================== */
static void *alloc_rw_page(size_t bytes) {
#if defined(_WIN32)
  return VirtualAlloc(NULL, bytes, MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE);
#elif defined(MAP_ANONYMOUS)
  void *p = mmap(NULL, bytes, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
  return (p == MAP_FAILED) ? NULL : p;
#elif defined(MAP_ANON)
  void *p = mmap(NULL, bytes, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANON, -1, 0);
  return (p == MAP_FAILED) ? NULL : p;
#else
  (void)bytes;
  return NULL;
#endif
}

static int lock_rx_page(void *page, size_t bytes) {
#if defined(_WIN32)
  DWORD old_prot = 0;
  if (!VirtualProtect(page, bytes, PAGE_EXECUTE_READ, &old_prot)) return 0;
  FlushInstructionCache(GetCurrentProcess(), page, bytes);
  return 1;
#else
  if (mprotect(page, bytes, PROT_READ | PROT_EXEC) != 0) return 0;
#if defined(__GNUC__) || defined(__clang__)
  __builtin___clear_cache((char *)page, (char *)page + bytes);
#endif
  return 1;
#endif
}

static void free_exec_page(void *page, size_t bytes) {
  if (!page) return;
#if defined(_WIN32)
  (void)bytes;
  VirtualFree(page, 0, MEM_RELEASE);
#else
  munmap(page, bytes);
#endif
}

/* 0.5 ms deterministic canary test including non-multiple-of-4 row tail (rows = 19, cols = 140 -> stride = 192)
   and ReLU^2 high-dynamic-range spike blocks so no mis-encoded opcode can ever slip past startup! */
static int run_canary_self_test(EvlMetalKernels *k) {
  enum { ROWS = 19, COLS = 140, STRIDE = 192, BLOCKS = 3 };
  signed char w[ROWS * STRIDE];
  float scales[ROWS], x_f32[STRIDE], x_bscales[BLOCKS], y_ref[ROWS], y_hot[ROWS], y_cold[ROWS];
  short x_q15[STRIDE];
  EvlMatvecTask task;
  unsigned int rng = 0x9E3779B9U;
  int r, c;
  double dot = 0.0, na = 0.0, nb = 0.0;
  float max_err = 0.0f;

  memset(w, 0, sizeof(w));
  memset(x_f32, 0, sizeof(x_f32));
  for (c = 0; c < COLS; c++) {
    rng = rng * 1664525U + 1013904223U;
    /* Block 0: normal values; Block 1: ReLU^2 spike (~32.0); Block 2: tiny tail (~0.02) */
    if (c < 64) x_f32[c] = ((int)(rng & 255) - 128) * 0.01f;
    else if (c < 128) x_f32[c] = ((int)(rng & 255)) * 0.125f;
    else x_f32[c] = ((int)(rng & 255) - 128) * 0.0002f;
  }
  for (r = 0; r < ROWS; r++) {
    scales[r] = 0.015f + 0.002f * (float)r;
    for (c = 0; c < COLS; c++) {
      rng = rng * 1664525U + 1013904223U;
      w[r * STRIDE + c] = (signed char)((int)(rng % 255U) - 127);
    }
  }
  evl_quantize_x_q15(x_f32, COLS, STRIDE, x_q15, x_bscales);

  memset(&task, 0, sizeof(task));
  task.w_rows     = w;
  task.row_scales = scales;
  task.x_q15      = x_q15;
  task.x_bscales  = x_bscales;
  task.x_f32      = x_f32;
  task.stride     = STRIDE;
  task.num_blocks = BLOCKS;
  task.row_start  = 0;
  task.row_end    = ROWS;

  task.y_out = y_ref;
  evl_kernel_scalar_f32(&task);

  memset(y_hot, 0, sizeof(y_hot));
  task.y_out = y_hot;
  k->fn_hot(&task);

  memset(y_cold, 0, sizeof(y_cold));
  task.y_out = y_cold;
  k->fn_cold(&task);

  for (r = 0; r < ROWS; r++) {
    float dh = (float)fabs((double)(y_hot[r] - y_ref[r]));
    float dc = (float)fabs((double)(y_cold[r] - y_hot[r]));
    if (dh > max_err) max_err = dh;
    if (dc > 1e-5f) return 0; /* hot and cold prefetch kernels must produce bit-identical math! */
    dot += (double)y_ref[r] * (double)y_hot[r];
    na  += (double)y_ref[r] * (double)y_ref[r];
    nb  += (double)y_hot[r] * (double)y_hot[r];
  }
  k->canary_cosine  = (na > 0.0 && nb > 0.0) ? (dot / (sqrt(na) * sqrt(nb))) : 1.0;
  k->canary_max_err = max_err;
  k->canary_ok = (k->canary_cosine >= 0.99999 && max_err < (k->exact_f32 ? 1e-3f : 0.02f)) ? 1 : 0;
  return k->canary_ok;
}

static int try_build_tier(EvlMetalKernels *k, const EvlSiliconInfo *silicon, EvlKernelTier tier, int exact_f32) {
  memset(k, 0, sizeof(*k));
  k->tier = tier;
  k->exact_f32 = exact_f32;

  if (tier == EVL_TIER_SCALAR) {
    k->fn_hot  = exact_f32 ? evl_kernel_scalar_f32 : evl_kernel_scalar_q15;
    k->fn_cold = k->fn_hot;
    return run_canary_self_test(k);
  }

#if defined(EVL_JIT_X64)
  /* In --exact-f32 mode, AVX2 has a dedicated raw machine-code FMA F32 emitter; non-AVX2 uses C89 F32 */
  if (exact_f32 && tier != EVL_TIER_AVX2_FMA) {
    if (tier == EVL_TIER_AVX512BW && silicon->has_avx2 && silicon->has_fma) {
      tier = EVL_TIER_AVX2_FMA;
      k->tier = tier;
    } else {
      k->tier = EVL_TIER_SCALAR;
      k->fn_hot = k->fn_cold = evl_kernel_scalar_f32;
      return run_canary_self_test(k);
    }
  }
  {
    size_t page_sz = 8192;
    unsigned char *page = (unsigned char *)alloc_rw_page(page_sz);
    size_t hot_len = 0, cold_off = 4096, cold_len = 0;
    if (!page) return 0;
    memset(page, 0xCC /* INT3 guard padding */, page_sz);

    if (exact_f32 && tier == EVL_TIER_AVX2_FMA) {
      hot_len  = emit_x64_avx2_f32(page, 4096, 1, silicon->prefetch_hot_dist);
      cold_len = emit_x64_avx2_f32(page + cold_off, 4096, 0, silicon->prefetch_cold_dist);
    } else if (tier == EVL_TIER_AVX512BW) {
      hot_len  = emit_x64_avx512bw_q15(page, 4096, 1, silicon->prefetch_hot_dist);
      cold_len = emit_x64_avx512bw_q15(page + cold_off, 4096, 0, silicon->prefetch_cold_dist);
    } else if (tier == EVL_TIER_AVX2_FMA) {
      hot_len  = emit_x64_avx2_q15(page, 4096, 1, silicon->prefetch_hot_dist);
      cold_len = emit_x64_avx2_q15(page + cold_off, 4096, 0, silicon->prefetch_cold_dist);
    } else if (tier == EVL_TIER_SSE41) {
      hot_len  = emit_x64_sse_q15(page, 4096, 1, 1, silicon->prefetch_hot_dist);
      cold_len = emit_x64_sse_q15(page + cold_off, 4096, 1, 0, silicon->prefetch_cold_dist);
    } else if (tier == EVL_TIER_SSE2) {
      hot_len  = emit_x64_sse_q15(page, 4096, 0, 1, silicon->prefetch_hot_dist);
      cold_len = emit_x64_sse_q15(page + cold_off, 4096, 0, 0, silicon->prefetch_cold_dist);
    }

    if (hot_len == 0 || cold_len == 0 || !lock_rx_page(page, page_sz)) {
      free_exec_page(page, page_sz);
      return 0;
    }
    k->exec_page       = page;
    k->page_bytes      = page_sz;
    k->hot_code_bytes  = hot_len;
    k->cold_code_bytes = cold_len;
    k->fn_hot          = (EvlRawKernelFn)(void *)page;
    k->fn_cold         = (EvlRawKernelFn)(void *)(page + cold_off);
    if (!run_canary_self_test(k)) {
      free_exec_page(page, page_sz);
      memset(k, 0, sizeof(*k));
      return 0;
    }
    return 1;
  }
#elif defined(EVL_JIT_X86_32)
  if (!exact_f32 && tier >= EVL_TIER_SSE2 && silicon->has_sse2) {
    size_t page_sz = 8192;
    unsigned char *page = (unsigned char *)alloc_rw_page(page_sz);
    size_t hot_len, cold_len;
    if (!page) return 0;
    memset(page, 0xCC, page_sz);
    hot_len  = emit_x86_32_sse2_q15(page, 4096, 1, silicon->prefetch_hot_dist);
    cold_len = emit_x86_32_sse2_q15(page + 4096, 4096, 0, silicon->prefetch_cold_dist);
    if (!lock_rx_page(page, page_sz)) { free_exec_page(page, page_sz); return 0; }
    k->tier            = EVL_TIER_SSE2;
    k->exec_page       = page;
    k->page_bytes      = page_sz;
    k->hot_code_bytes  = hot_len;
    k->cold_code_bytes = cold_len;
    k->fn_hot          = (EvlRawKernelFn)(void *)page;
    k->fn_cold         = (EvlRawKernelFn)(void *)(page + 4096);
    if (!run_canary_self_test(k)) {
      free_exec_page(page, page_sz);
      memset(k, 0, sizeof(*k));
      return 0;
    }
    return 1;
  }
#endif
  (void)silicon;
  return 0;
}

int evl_jit_init(EvlMetalKernels *k, const EvlSiliconInfo *silicon, EvlKernelTier requested_tier, int exact_f32) {
  int t = (int)requested_tier;
  if (t > (int)silicon->best_tier) t = (int)silicon->best_tier;
  for (; t >= (int)EVL_TIER_SCALAR; t--) {
    if (try_build_tier(k, silicon, (EvlKernelTier)t, exact_f32)) return 1;
  }
  return try_build_tier(k, silicon, EVL_TIER_SCALAR, exact_f32);
}

void evl_jit_free(EvlMetalKernels *k) {
  if (!k) return;
  if (k->exec_page) free_exec_page(k->exec_page, k->page_bytes);
  memset(k, 0, sizeof(*k));
}

size_t evl_jit_dump_hex(const EvlMetalKernels *k, char *hex_out, size_t hex_cap) {
  static const char hex[] = "0123456789abcdef";
  const unsigned char *p;
  size_t i, pos = 0;
  if (!k || !k->exec_page || k->hot_code_bytes == 0) {
    if (hex_cap > 0) hex_out[0] = '\0';
    return 0;
  }
  p = (const unsigned char *)k->exec_page;
  for (i = 0; i < k->hot_code_bytes && pos + 3 < hex_cap; i++) {
    hex_out[pos++] = hex[(p[i] >> 4) & 0xF];
    hex_out[pos++] = hex[p[i] & 0xF];
  }
  hex_out[pos] = '\0';
  return k->hot_code_bytes;
}
