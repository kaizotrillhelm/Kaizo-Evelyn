#!/usr/bin/env python3
"""build_phillips_pp_corpus.py
Builds the 10,000-row training corpus (phillips_pp_train.jsonl) and Zero-RAM .eshf shelf (phillips_pp.eshf)
for the 4th Sovereign Quartet model:
  Phillips++ — Pure Polyglot Systems & Machine-Level Programming Engine
    1. Machine Language / Raw Hex Opcodes (x86_64 System V & Win64 REX/VEX, Raw WASM Binary Modules, ARM64/RISC-V) + NASM AVX2/SSE2 Assembly (26%)
    2. Bare-Metal C (C89/C99/C11) & Zero-Alloc SIMD C++20 (22%)
    3. Panic-Free #[no_std] Systems Rust (20%)
    4. JavaScript TypedArray/WASM JIT + Mandatory CCORE Three.js + 5-Domain Tangible Proof Foundation (32%)

Hard Invariants:
  - Mandatory CCORE Three.js mix (ThreeJS-3D-Scenes, ThreeJS-3D-Scenes-v2, ThreeJS-3D-GLB-Assets).
  - 0% held-out benchmark overlap & 0 commercial audio/synth brand leaks.
  - 0% sequence truncation at CTX=2048 (overlong_dropped == 0).
"""
import json
import os
import random
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)

import build_trinity_20mb_runpod_corpora as base


def gen_machine_hex_and_asm_rows(rng: random.Random, count: int) -> list[dict]:
    hex_specs = [
        ("int64_t add_i64(int64_t a, int64_t b) returning a + b", "x86_64_sysv", "488d0437c3", 5,
         ["48 8d 04 37  lea rax, [rdi + rsi]", "c3           ret"]),
        ("int64_t sub_i64(int64_t a, int64_t b) returning a - b", "x86_64_sysv", "4889f84829f0c3", 7,
         ["48 89 f8     mov rax, rdi", "48 29 f0     sub rax, rsi", "c3           ret"]),
        ("int64_t mul_i64(int64_t a, int64_t b) returning a * b", "x86_64_sysv", "4889f8480faff6c3", 8,
         ["48 89 f8        mov rax, rdi", "48 0f af f6     imul rax, rsi", "c3              ret"]),
        ("uint64_t xor_u64(uint64_t a, uint64_t b) returning a ^ b", "x86_64_sysv", "4889f84831f0c3", 7,
         ["48 89 f8     mov rax, rdi", "48 31 f0     xor rax, rsi", "c3           ret"]),
        ("uint64_t and_u64(uint64_t a, uint64_t b) returning a & b", "x86_64_sysv", "4889f84821f0c3", 7,
         ["48 89 f8     mov rax, rdi", "48 21 f0     and rax, rsi", "c3           ret"]),
        ("int64_t max_i64(int64_t a, int64_t b) branchless via cmp + cmovl", "x86_64_sysv", "4889f84839f7480f4cf6c3", 11,
         ["48 89 f8        mov rax, rdi", "48 39 f7        cmp rdi, rsi", "48 0f 4c f6     cmovl rax, rsi", "c3              ret"]),
        ("uint64_t popcnt_u64(uint64_t x) hardware bit count", "x86_64_sysv", "f3480fb8c7c3", 6,
         ["f3 48 0f b8 c7  popcnt rax, rdi", "c3              ret"]),
        ("uint64_t bswap_u64(uint64_t x) endian byte-swap", "x86_64_sysv", "4889f8480fc8c3", 7,
         ["48 89 f8     mov rax, rdi", "48 0f c8     bswap rax", "c3           ret"]),
        ("int64_t add_i64_win64(int64_t a, int64_t b) on Windows x64 ABI (RCX, RDX)", "x86_64_win64", "488d0411c3", 5,
         ["48 8d 04 11  lea rax, [rcx + rdx]", "c3           ret"]),
        ("minimal valid WebAssembly binary module exporting add(i32, i32) -> i32", "wasm32_mvp",
         "0061736d0100000001070160027f7f017f030201000707010361646400000a09010700200020016a0b", 41,
         ["00 61 73 6d 01 00 00 00  magic + v1", "20 00 20 01 6a 0b        local.get 0; local.get 1; i32.add; end"]),
        ("minimal valid WebAssembly binary module exporting mul(i32, i32) -> i32", "wasm32_mvp",
         "0061736d0100000001070160027f7f017f03020100070701036d756c00000a09010700200020016c0b", 41,
         ["00 61 73 6d 01 00 00 00  magic + v1", "20 00 20 01 6c 0b        local.get 0; local.get 1; i32.mul; end"]),
        ("ARM64 AArch64 little-endian machine bytes for int64_t add_x0_x1(int64_t a, int64_t b)", "aarch64_le",
         "0000018bc0035fd6", 8,
         ["00 00 01 8b  add x0, x0, x1", "c0 03 5f d6  ret"]),
        ("RISC-V RV64I little-endian machine bytes for int64_t add_a0_a1(int64_t a, int64_t b)", "riscv64_le",
         "b385b50067800000", 8,
         ["b3 85 b5 00  add a1_to_a0: add a0, a1, a1/a0", "67 80 00 00  ret (jalr x0, x1, 0)"]),
    ]

    asm_templates = [
        (
            "dot_i16_avx2(const int16_t* a, const int16_t* b, size_t blocks16) accumulating paired int32 products via vpmaddwd",
            "```nasm\nglobal dot_i16_avx2\nsection .text\nalign 32\ndot_i16_avx2:\n  vpxor ymm0, ymm0, ymm0\n  test rdx, rdx\n  jz .done\n.loop:\n  vmovdqu ymm1, [rdi]\n  vpmaddwd ymm1, ymm1, [rsi]\n  vpaddd ymm0, ymm0, ymm1\n  add rdi, 32\n  add rsi, 32\n  dec rdx\n  jnz .loop\n.done:\n  vextracti128 xmm1, ymm0, 1\n  vpaddd xmm0, xmm0, xmm1\n  vpshufd xmm1, xmm0, 0x4e\n  vpaddd xmm0, xmm0, xmm1\n  vpshufd xmm1, xmm0, 0xb1\n  vpaddd xmm0, xmm0, xmm1\n  vmovd eax, xmm0\n  vzeroupper\n  ret\n```",
        ),
        (
            "saxpy_fma_avx2(float* y, const float* x, float alpha, size_t blocks8) computing y[i] += alpha * x[i] via vbroadcastss + vfmadd231ps",
            "```nasm\nglobal saxpy_fma_avx2\nsection .text\nalign 32\nsaxpy_fma_avx2:\n  vbroadcastss ymm2, xmm0\n  test rdx, rdx\n  jz .exit\n.loop:\n  vmovups ymm0, [rdi]\n  vmovups ymm1, [rsi]\n  vfmadd231ps ymm0, ymm1, ymm2\n  vmovups [rdi], ymm0\n  add rdi, 32\n  add rsi, 32\n  dec rdx\n  jnz .loop\n.exit:\n  vzeroupper\n  ret\n```",
        ),
        (
            "relu2_f32_sse2(float* buf, size_t blocks4) computing max(0, x)^2 in-place with zero branches",
            "```nasm\nglobal relu2_f32_sse2\nsection .text\nalign 16\nrelu2_f32_sse2:\n  xorps xmm2, xmm2\n  test rsi, rsi\n  jz .done\n.loop:\n  movups xmm0, [rdi]\n  maxps xmm0, xmm2\n  mulps xmm0, xmm0\n  movups [rdi], xmm0\n  add rdi, 16\n  dec rsi\n  jnz .loop\n.done:\n  ret\n```",
        ),
        (
            "int8_q15_dot_avx2(const int8_t* w, const int16_t* x, size_t blocks16) sign-extending int8 weights via vpmovsxbw + vpmaddwd",
            "```nasm\nglobal int8_q15_dot_avx2\nsection .text\nalign 32\nint8_q15_dot_avx2:\n  vpxor ymm0, ymm0, ymm0\n  test rdx, rdx\n  jz .reduce\n.loop:\n  vpmovsxbw ymm1, [rdi]\n  vpmaddwd ymm1, ymm1, [rsi]\n  vpaddd ymm0, ymm0, ymm1\n  add rdi, 16\n  add rsi, 32\n  dec rdx\n  jnz .loop\n.reduce:\n  vextracti128 xmm1, ymm0, 1\n  vpaddd xmm0, xmm0, xmm1\n  vphaddd xmm0, xmm0, xmm0\n  vphaddd xmm0, xmm0, xmm0\n  vmovd eax, xmm0\n  vzeroupper\n  ret\n```",
        ),
    ]

    rows = []
    for idx in range(count):
        sub_i = idx // 3
        if idx % 3 in (0, 1):
            # Include parameterized immediate arithmetic machine-hex generation so Phillips++ learns exact little-endian immediate encoding!
            if sub_i % 3 == 0:
                imm = 1 + (sub_i % 120)
                imm_hex = f"{imm:02x}"
                prompt = f"[MACHINE_HEX] Emit raw x86_64 System V machine-code hex bytes for int64_t add_imm_{imm}(int64_t a) returning a + {imm}, with disassembly:"
                target = json.dumps({
                    "arch": "x86_64_sysv",
                    "hex": f"488d47{imm_hex}c3",
                    "bytes": 5,
                    "disasm": [f"48 8d 47 {imm_hex}  lea rax, [rdi + 0x{imm_hex}]", "c3           ret"],
                }, separators=(",", ":"))
            else:
                desc, arch, hx, nb, dis = hex_specs[sub_i % len(hex_specs)]
                prompt = f"[MACHINE_HEX] Emit raw machine-code hex bytes for {desc}, with instruction breakdown:"
                target = json.dumps({"arch": arch, "hex": hx, "bytes": nb, "disasm": dis}, separators=(",", ":"))
            rows.append({"group": f"phil_hex_{sub_i % 16}", "prompt": prompt, "target": target, "heads": [0.45, 1.0, 1.0, 0.0, 0.0]})
        else:
            desc, code = asm_templates[sub_i % len(asm_templates)]
            rows.append({
                "group": f"phil_asm_{sub_i % 12}",
                "prompt": f"[ASM_X86_64] Write a clean NASM x86_64 SIMD assembly routine {desc}:",
                "target": code,
                "heads": [0.50, 1.0, 1.0, 0.0, 0.0],
            })
    return rows


def gen_c_and_cpp_rows(rng: random.Random, count: int) -> list[dict]:
    c_templates = [
        (
            "[CODE_C] Write a zero-dependency C99 64-byte-aligned bump arena allocator struct and arena_alloc(Arena* a, size_t size):",
            "```c\n#include <stddef.h>\n#include <stdint.h>\n\ntypedef struct {\n  uint8_t *buf;\n  size_t cap;\n  size_t off;\n} Arena;\n\nvoid *arena_alloc(Arena *a, size_t size) {\n  size_t aligned = (a->off + 63u) & ~(size_t)63u;\n  if (aligned > a->cap || size > a->cap - aligned) return NULL;\n  a->off = aligned + size;\n  return a->buf + aligned;\n}\n```",
        ),
        (
            "[CODE_C] Write a branch-minimal C99 FNV-1a 64-bit hash function fnv1a_64(const uint8_t* data, size_t len):",
            "```c\n#include <stddef.h>\n#include <stdint.h>\n\nuint64_t fnv1a_64(const uint8_t *data, size_t len) {\n  uint64_t h = 14695981039346656037ULL;\n  for (size_t i = 0; i < len; i++) {\n    h ^= (uint64_t)data[i];\n    h *= 1099511628211ULL;\n  }\n  return h;\n}\n```",
        ),
        (
            "[CODE_C] Write a bare-metal C99 int8-by-int16 Q15 dot-product kernel dot_i8_i16(const int8_t* w, const int16_t* x, size_t n, float scale):",
            "```c\n#include <stddef.h>\n#include <stdint.h>\n\nfloat dot_i8_i16(const int8_t *w, const int16_t *x, size_t n, float scale) {\n  int32_t acc0 = 0, acc1 = 0;\n  size_t i = 0;\n  for (; i + 1 < n; i += 2) {\n    acc0 += (int32_t)w[i] * (int32_t)x[i];\n    acc1 += (int32_t)w[i + 1] * (int32_t)x[i + 1];\n  }\n  if (i < n) acc0 += (int32_t)w[i] * (int32_t)x[i];\n  return (float)(acc0 + acc1) * scale;\n}\n```",
        ),
        (
            "[CODE_CPP] Write a zero-allocation C++20 constexpr-friendly power-of-two RingBuf<T, N> with noexcept push and pop:",
            "```cpp\n#include <cstddef>\n\ntemplate <typename T, std::size_t N>\nstruct RingBuf {\n  static_assert((N & (N - 1)) == 0, \"N must be power of two\");\n  T data[N]{};\n  std::size_t head = 0, tail = 0;\n\n  constexpr bool push(const T& v) noexcept {\n    if (head - tail == N) return false;\n    data[head++ & (N - 1)] = v;\n    return true;\n  }\n  constexpr bool pop(T& out) noexcept {\n    if (head == tail) return false;\n    out = data[tail++ & (N - 1)];\n    return true;\n  }\n};\n```",
        ),
        (
            "[CODE_CPP] Write a zero-heap C++20 span-based RMSNorm function rms_norm_inplace(std::span<float> x, std::span<const float> g, float eps):",
            "```cpp\n#include <cmath>\n#include <span>\n\nvoid rms_norm_inplace(std::span<float> x, std::span<const float> g, float eps = 1e-5f) noexcept {\n  if (x.empty() || g.size() < x.size()) return;\n  float ss = 0.0f;\n  for (float v : x) ss += v * v;\n  const float inv = 1.0f / std::sqrt(ss / static_cast<float>(x.size()) + eps);\n  for (std::size_t i = 0; i < x.size(); ++i) x[i] = x[i] * inv * g[i];\n}\n```",
        ),
    ]
    rows = []
    for idx in range(count):
        sub_i = idx // len(c_templates)
        p, t = c_templates[idx % len(c_templates)]
        rows.append({"group": f"phil_ccpp_{sub_i % 16}", "prompt": p, "target": t, "heads": [0.42, 1.0, 1.0, 0.0, 0.0]})
    return rows


def gen_rust_systems_rows(rng: random.Random, count: int) -> list[dict]:
    rust_templates = [
        (
            "[CODE_RUST] Write a panic-free #[no_std] Rust function dot_q15_chunks(a: &[i16], b: &[i16]) -> i64 using chunks_exact(8) for clean LLVM SIMD vectorization:",
            "```rust\npub fn dot_q15_chunks(a: &[i16], b: &[i16]) -> i64 {\n    let n = core::cmp::min(a.len(), b.len());\n    let (a_head, a_rem) = a[..n].split_at(n & !7);\n    let (b_head, b_rem) = b[..n].split_at(n & !7);\n    let mut acc: i64 = 0;\n    for (ca, cb) in a_head.chunks_exact(8).zip(b_head.chunks_exact(8)) {\n        let mut s: i32 = 0;\n        for i in 0..8 {\n            s += (ca[i] as i32) * (cb[i] as i32);\n        }\n        acc += s as i64;\n    }\n    for (&x, &y) in a_rem.iter().zip(b_rem.iter()) {\n        acc += (x as i64) * (y as i64);\n    }\n    acc\n}\n```",
        ),
        (
            "[CODE_RUST] Write a zero-copy #[no_std] Rust ROY3 4-byte magic header verifier check_roy3_magic(bytes: &[u8]) -> Option<u32> reading little-endian version:",
            "```rust\npub fn check_roy3_magic(bytes: &[u8]) -> Option<u32> {\n    if bytes.len() < 8 || &bytes[0..4] != b\"ROY3\" {\n        return None;\n    }\n    let ver = u32::from_le_bytes([bytes[4], bytes[5], bytes[6], bytes[7]]);\n    Some(ver)\n}\n```",
        ),
        (
            "[CODE_RUST] Write a #[repr(C)] FFI-safe fixed BumpArena<'a> in #[no_std] Rust with checked 16-byte aligned slice allocation:",
            "```rust\n#[repr(C)]\npub struct BumpArena<'a> {\n    buf: &'a mut [u8],\n    off: usize,\n}\n\nimpl<'a> BumpArena<'a> {\n    pub fn new(buf: &'a mut [u8]) -> Self {\n        Self { buf, off: 0 }\n    }\n    pub fn alloc(&mut self, len: usize) -> Option<&mut [u8]> {\n        let aligned = self.off.checked_add(15)? & !15;\n        let end = aligned.checked_add(len)?;\n        if end > self.buf.len() {\n            return None;\n        }\n        self.off = end;\n        Some(&mut self.buf[aligned..end])\n    }\n}\n```",
        ),
        (
            "[CODE_RUST] Write a panic-free #[no_std] Rust CRC32-IEEE calculator crc32_ieee(data: &[u8]) -> u32:",
            "```rust\npub fn crc32_ieee(data: &[u8]) -> u32 {\n    let mut crc: u32 = 0xFFFF_FFFF;\n    for &b in data {\n        crc ^= b as u32;\n        for _ in 0..8 {\n            let mask = (crc & 1).wrapping_neg();\n            crc = (crc >> 1) ^ (0xEDB8_8320 & mask);\n        }\n    }\n    !crc\n}\n```",
        ),
    ]
    rows = []
    for idx in range(count):
        sub_i = idx // len(rust_templates)
        p, t = rust_templates[idx % len(rust_templates)]
        rows.append({"group": f"phil_rust_{sub_i % 16}", "prompt": p, "target": t, "heads": [0.45, 1.0, 1.0, 0.0, 0.0]})
    return rows


def build_phillips_pp_dataset(tok, ccore_rows: list[dict], rng: random.Random) -> tuple[list[dict], list[dict], dict]:
    shelf_records = [
        {"shelf": "phillips_machine", "topic": "x86_64 System V Win64 REX VEX machine hex opcodes WASM binary AArch64 RISC-V",
         "fullText": "x86_64 System V ABI passes int/ptr args in RDI, RSI, RDX, RCX, R8, R9 (Win64: RCX, RDX, R8, R9) and returns in RAX. 48 8d 04 37 c3 encodes lea rax, [rdi + rsi]; ret. VEX.256 vpmaddwd ymm1, ymm1, [rsi] multiplies paired int16 into int32. WebAssembly modules begin with 00 61 73 6d 01 00 00 00 (opcode 6a = i32.add, 6c = i32.mul, 0b = end)."},
        {"shelf": "phillips_asm", "topic": "NASM GAS x86_64 AVX2 SSE2 FMA Q15 SIMD assembly alignment vzeroupper",
         "fullText": "Align hot SIMD loops to 32 bytes, sign-extend int8 weights via vpmovsxbw, accumulate paired int32 products via vpmaddwd + vpaddd, horizontal-reduce once after the K-loop, and always execute vzeroupper before ret."},
        {"shelf": "phillips_c_cpp", "topic": "C89 C99 C11 64-byte arena allocator FNV1a C++20 constexpr span noexcept",
         "fullText": "Prefer fixed-capacity 64-byte cache-line-aligned arena allocators, explicit stdint widths, branchless inner loops, and zero-heap C++20 std::span / constexpr / noexcept kernels."},
        {"shelf": "phillips_rust", "topic": "Rust no_std chunks_exact split_at repr(C) FFI zero-copy ownership lifetimes",
         "fullText": "Write panic-free #[no_std] Rust systems code using checked arithmetic, chunks_exact(8) for clean LLVM auto-vectorization, and #[repr(C)] FFI structs."},
        {"shelf": "phillips_js_wasm", "topic": "JavaScript Uint8Array WebAssembly JIT TypedArray CCORE Three.js",
         "fullText": "Emit valid Uint8Array WebAssembly binary modules directly in pure ES5/ES6 JavaScript with zero external dependencies, drive TypedArray buffers without GC churn, and render deterministic Three.js 3D WebGL scenes."},
    ]

    quotas = base.hamilton_quotas({
        "machine_hex_asm": 0.26,
        "c_and_cpp": 0.22,
        "rust_systems": 0.20,
        "js_wasm_three": 0.32,
    }, 10000)

    hex_asm_pool = gen_machine_hex_and_asm_rows(rng, quotas["machine_hex_asm"])
    ccpp_pool = gen_c_and_cpp_rows(rng, quotas["c_and_cpp"])
    rust_pool = gen_rust_systems_rows(rng, quotas["rust_systems"])

    # JS + WASM JIT + Mandatory CCORE Three.js + Full 5-Domain Tangible Proof Foundation (3,200 rows)
    wasm_js_rows = []
    for idx in range(250):
        op_name, opcode_hex = [("add", "0x6a"), ("sub", "0x6b"), ("mul", "0x6c")][idx % 3]
        fn_bytes = [ord(c) for c in op_name]
        wasm_js_rows.append({
            "group": f"phil_wasm_js_{idx % 8}",
            "prompt": f"[WASM_HEX_JS] Write a pure JavaScript function makeWasm_{op_name}() returning a valid Uint8Array WebAssembly binary module exporting {op_name}(a, b) -> i32:",
            "target": (
                f"```js\nfunction makeWasm_{op_name}() {{\n"
                "  return new Uint8Array([\n"
                "    0x00,0x61,0x73,0x6d, 0x01,0x00,0x00,0x00,\n"
                "    0x01,0x07,0x01,0x60,0x02,0x7f,0x7f,0x01,0x7f,\n"
                "    0x03,0x02,0x01,0x00,\n"
                f"    0x07,0x07,0x01,0x03,{fn_bytes[0]},{fn_bytes[1]},{fn_bytes[2]},0x00,0x00,\n"
                f"    0x0a,0x09,0x01,0x07,0x00,0x20,0x00,0x20,0x01,{opcode_hex},0x0b\n"
                "  ]);\n}\n```"
            ),
            "heads": [0.45, 1.0, 1.0, 0.0, 0.0],
        })

    p_math = base.gen_math_rows([0.25, 0.0, 0.0, 0.0, 0.0])
    p_mul = [r for r in p_math if r["group"].startswith("math_mul_")][:617]
    p_lin = [r for r in p_math if r["group"].startswith("math_lin_")][:233]
    cc_take = ccore_rows[: min(len(ccore_rows), 320)]
    p_code_js = base.gen_code_js_rows(rng, 680, [0.35, 1.0, 0.0, 0.0, 0.0])
    p_web = base.gen_webapp_rows(rng, 520, [0.40, 1.0, 1.0, 0.0, 1.0])
    p_three = base.gen_threejs_webgl_rows(rng, 220, [0.45, 1.0, 1.0, 0.0, 1.0])  # 440 rows
    p_trk = base.sample_bucket(base.gen_tracker_rows([0.30, 1.0, 1.0, 0.0, 1.0]), 140, rng)

    js_foundation = (cc_take + wasm_js_rows + p_code_js + p_web + p_three + p_mul + p_lin + p_trk)[: quotas["js_wasm_three"]]

    buckets = {
        "machine_hex_asm": hex_asm_pool,
        "c_and_cpp": ccpp_pool,
        "rust_systems": rust_pool,
        "js_wasm_three": js_foundation,
    }
    selected = []
    actual = {}
    for k in sorted(quotas.keys()):
        part = buckets[k][: quotas[k]]
        for r in part:
            rc = dict(r)
            rc["bucket"] = k
            selected.append(rc)
        actual[k] = len(part)

    rng.shuffle(selected)
    return selected, shelf_records, {"quotas": quotas, "actual": actual}


def main():
    rng = random.Random(20261129)
    vocab_path = os.path.join(base.OUT_DIR, "trinity_20mb_vocab512.json")
    if not os.path.isfile(vocab_path):
        vocab_path = base.build_vocab_512()
    tok = base.load_tokenizer(vocab_path)
    ccore_rows, ccore_counts = base.load_ccore_threejs_clean(tok, max_tokens=1850, limit_per_src=180)
    assert len(ccore_rows) >= 60, f"Expected mandatory CCORE Three.js rows, got {len(ccore_rows)}"

    p_rows, p_recs, p_meta = build_phillips_pp_dataset(tok, ccore_rows, rng)
    p_jsonl = os.path.join(base.OUT_DIR, "phillips_pp_train.jsonl")
    p_aud = base.audit_and_write_jsonl("phillips_pp", p_rows, tok, p_jsonl)
    assert p_aud["overlong_dropped"] == 0, p_aud

    eshf_info = base.write_eshf_via_node({"phillips_pp": p_recs})
    out = {
        "displayName": "Phillips++",
        "jsonl": p_jsonl,
        "ccore_sources": ccore_counts,
        **p_meta,
        "audit": p_aud,
        "eshf": eshf_info["phillips_pp"],
    }
    print(json.dumps(out, indent=2))


if __name__ == "__main__":
    main()
