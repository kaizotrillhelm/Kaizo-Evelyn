# Evelyn design specs

LLM-handable design specs for the Evelyn agent, base models, and LoRAs.  
**One folder per testing cycle.** Older cycles stay as history; never overwrite them in place.

## Layout

```
design_specs/
  README.md                 ← you are here
  CYCLES.md                 ← register of cycles (oldest → newest, newest at the bottom)
  cycles/
    YYYY-MM-DD_short_slug/  ← one directory per testing round
      00_INDEX.md
      SPEC_*.md
```

## Rule for new testing cycles

When a new round of probes / benches / Gate runs finishes:

1. Create `cycles/YYYY-MM-DD_<slug>/` (date = day the cycle’s evidence was gathered; slug = short name).
2. Write fresh `00_INDEX.md` + `SPEC_*.md` for **that round only** (pass/fail numbers from that round).
3. Append a row to `CYCLES.md` at the **bottom** (cycles go down the page in time order).
4. Do **not** edit prior cycle folders except for factual errata noted in that folder’s INDEX.

Hand an LLM: this README’s prompt prefix + **one cycle’s** `00_INDEX.md` + one `SPEC_*.md`.

## Prompt prefix

```
You are upgrading Evelyn training and agent features.
Read the attached design spec from one testing cycle only.
Propose a concrete upgrade plan with three tracks:
1) Base / student model training changes
2) LoRA / cartridge training changes
3) Agent feature / harness changes
Every proposal must cite a failing metric from that cycle and a measurable pass criterion.
Do not invent new products; stay inside the existing Evelyn ROY3 / .tlora / MCP-ISA / LFVM stack.
Prefer smallest change that clears the named gates.
```

## Current tip

See the last row of [`CYCLES.md`](CYCLES.md).
