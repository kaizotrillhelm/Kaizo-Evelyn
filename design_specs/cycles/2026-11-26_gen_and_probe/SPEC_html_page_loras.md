# Design spec — HTML page LoRAs (`html_page_1pass` / `html_page_looped`)

**Audience:** LLM planning **LoRA training** upgrades for HTML page completion.  
**Generated:** 2026-11-25.  
**Artifacts:**

| File | Base target |
|---|---|
| `G:\EvelynSmoke\models\html_page_1pass.tlora` | `evelyn_80m_1pass.roy3` |
| `G:\EvelynSmoke\models\html_page_looped.tlora` | `evelyn_80m_looped.roy3` |
| Twin exports | `html_export_1pass.roy3`, `html_export_looped.roy3` |

Pairs / makers: `G:\EvelynSmoke\make_html_pairs.py`, `html_pairs.jsonl`, `html_pairs_h100.jsonl`, gen2 HTML pairs.

---

## 1. Intended product

Small `.tlora` that, on an HTML prompt, continues a **valid page** (structure, closing tags) without needing a huge base. Trained with the cartridge **separator token** protocol (token `1` between prompt and answer).

---

## 2. Latest tests

Two different scores exist — do not mix them (`ALL_LORA_TEST_RESULTS.md` warns).

### 2.1 Separator test (scores that matter for training)

From compiled table:

| Cartridge | Tests | Expect | Memorized | Source |
|---|---:|---:|---:|---|
| Gen1 `html_page_1pass` | 12 | **12** | **0** | `GEN1_1PASS.jsonl` (expect was only `</html>` on many rows; first two prompts duplicated) |
| Gen1 `html_page_looped` | 10 | **10** | **0** | `GEN1_S1.jsonl` |
| Gen2 `html_page_1pass` | 10 | **7** | 0 | `GEN2_HTML1.jsonl` |
| Gen2 `html_page_looped` | 10 | **9** | 0 | `GEN2_B.jsonl` |

**Read:** model often emits something that **contains** the expected close tag / substring (**expect**), but does **not** memorize the full golden page (**memorized** 0).

### 2.2 Probe without separator (`probe_html.mjs`, `LORA_TESTS.jsonl`)

Separate lane — can show 0/10 or attach quirks even when separator scores are high. `LORA_TESTS.jsonl` also includes plain no-LoRA rows and attach attempts.

### 2.3 Cart-rank HTML on 80m_looped

With html LoRAs at r8–r64: **matched 1/1** on short `<button` probe; base r0 matched 0.

---

## 3. Failure modes

1. Weak full-page memorization / generalization (memorized=0).
2. Expect metric too weak (`</html>` only) → false confidence.
3. Gen2 sample scores drop vs Gen1.
4. Probe path omitting separator token understates ability.
5. Attach errors when looped cartridge pointed at 1pass base (seen in GEN1_1PASS attach storm).

---

## 4. Upgrade tracks

### Track A — Base training

- Slightly stronger HTML share in 80M continual / refresh helps, but LoRA should carry page templates.

### Track B — LoRA training (focus)

1. Raise target richness: full minimal documents, not only closing tags.
2. Grade with structure checks: has `<!DOCTYPE`/`<html`/`</html>`, balanced tags, no `THREE.` unless asked.
3. Always train+eval with separator token `1`.
4. Held-out pages never in train; report expect **and** memorized **and** HTML validator pass rate.
5. Gen3 (planned, not trained) should use verified pairs from `make_cartridge_gen3.py` path only after Gen2 sample lessons.

### Track C — Agent features

- `probe_html.mjs` / driver must use separator.
- Ban treating HTML LoRA as LFVM director.

---

## 5. Pass criteria

1. Separator held-out: expect ≥ 9/10 **and** structural validator ≥ 8/10 (not just `</html>`).
2. Memorized may stay low if validator pass is high (prefer generalization over rote).
3. Wrong-base CRC attach refused 100%.
4. Cart-rank short HTML probe match ≥ current r8 rate after retrain.

---

## 6. Evidence

- `G:\EvelynSmoke\ALL_LORA_TEST_RESULTS.md`
- `G:\EvelynSmoke\models\GEN1_1PASS.jsonl`, `GEN2_HTML1.jsonl`, `GEN2_B.jsonl`, `LORA_TESTS.jsonl`
- Tools: `Evelyn_2026-11-22/tools/probe_html.mjs`, `train_many_loras.py`
