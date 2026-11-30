# Evelyn, JavaScript edition

The reference edition. Plain ES5 with typed arrays; no packages, no build step.

```powershell
node evelyn_cli.js [--bin TINY.BIN] [--lib book.txt] [--data folder]   # terminal; profile and library kept in ./evelyn_data
start index.html                                                       # browser; kept in localStorage
node test\test_evelyn.js                                               # 48 unit tests
```

In a page, load `evelyn_core.js` and use the global `Evelyn`. In Node, `require("./evelyn_core.js")`.

| Name | What it is |
| --- | --- |
| `Evelyn.LZCodec`, `Evelyn.LibraryStore` | compression, base64, the library (`addEntry`, `search`, `ingestPlainText`, `toText`, `fromText`) |
| `Evelyn.Tiny2Model` | `loadFromArrayBuffer`, `step`, `think(text, creativity)`, `prime`, `exportKVCache`, `importKVCache` |
| `EvelynStream` (`evelyn_stream.js`) | layer streaming: `Tiny2StreamModel` (`loadFromBuffer`, `loadFromAsyncShards`, `think`, `thinkAsync`, `layerAt`), `buildSovereignManifest`, `splitTny2Shards`, `OffsetShelfStore`, `crc32`. Inspired by AirLLM; see the top-level README |
| `Evelyn.ProfileManager` | learner profile; `toCfg` and `fromCfg` read and write `USER.CFG` |
| `Evelyn.CodeSandbox`, `Evelyn.AdventureEngine`, `Evelyn.SwarmTutor` | coding lab, adventure, tutor |
| `Evelyn.MultiShelfLibrary`, `Evelyn.DeliberationSwarm` | several shelves with the number checker |
| `Evelyn.EvelynNet`, `Evelyn.quantizedQKDot` | packets for slow links, integer dot product |
| `Evelyn.Storage` | localStorage in a browser, memory otherwise; `useDirectory(folder)` keeps keys as files under Node |
| `Evelyn.AudioDriver` | browser speech, with a square-wave fallback; `chirpPlan(text)` lists the notes |

| `EvelynRoy3` (`evelyn_roy3.js`), `EvelynTrain` (`evelyn_train.js`) | the `ROY3` engine (`Roy3Model`: rotary attention, `predictHeads`, `KV31`) and a trainer for `ROY3` and `TNY2` in plain JavaScript (`EvelynTrainer.train`, `trainAsync`, `exportBinary`; `node evelyn_train.js --builtin-demo out.roy3`) |
| `EvelynLockRing` (`evelyn_lock_ring.js`) | `.eshf` shelves whose text stays on disk (`writeEshf`, `buildEshfBuffer`, `openEshf`, `openEshfBlob`), the 128-bit bit-sliced index, `ContextLock`, and `LockRingPipeline` (reads and CRC32-checks slices, on a second core in Node) |
| `EvelynCartridges` (`evelyn_cartridges.js`) | `CartridgeDeck`: a domain times an audience, switched by a memory copy; `verifyVideoCode`; the starter training rows |
| `EvelynBrowserStore` (`evelyn_browser_store.js`) | IndexedDB for bytes (a trained Echo, a shelf), memory when it is not there |
| `EvelynInferEngine` (`evelyn_infer_engine.js`) | `kvAndRooflineMath`, `PagedKVManager` (CoW + Hot→Warm→Cold), `ContinuousChunkedScheduler`, `modelDisaggregatedPD` |
| `EvelynAiGateway` (`evelyn_ai_gateway.js`) | `SloAndFinOpsTracker` (p50/p95/p99 + $/1M + KEDA), `SemanticSimHashCache`, `PrefixAwareGateway`, `AdmissionLedger` (decode-before-prefill, refuse-instead-of-truncate, idle KV, shortage unload) |
| `EvelynGgufDriver` (`evelyn_gguf_driver.js`) | llama-server / Magnitude OpenAI driver; `createMagnitudeDriver`, `checkContextBudget` (cascade grammar + loop breaker stay here) |
| `EvelynSpeculate` (`evelyn_speculate.js`) | n-gram / Roy3 draft bridge; `MeasuredDrafterPolicy` (prefill undrafted, unmeasured off, width from acceptance) |
| `EvelynCapabilityTraces` (`evelyn_capability_traces.js`) | Capability graph, delivered-answer traces, sealed train/dev/calibration/final splits |
| `EvelynImproveLoop` (`evelyn_improve_loop.js`) | Prompt/tool optimiser (winner = git-diff patch), escalation fine-tune rows with assistant-only loss |
| `EvelynActivation` (`evelyn_activation.js`) | Atomic activate with backtest; previous model stays live until smoke + backtest pass |
| `EvelynOmniLink` (`evelyn_omnilink_bridge.js`, `omnilink_studio.html`) | Universal multi-transport discovery (all USB/OTG/USB-C, Serial/SWD, IEEE-1284 Parallel, 38 kHz Infrared, AFSK/ISM Radio), `L0–L5` comprehension classifier, safe heater-kill vape/MCU reprogrammer + Undo Vault, auto-presets/knobs/sliders/XY surface, and Master USB Controller Patchbay API |
| `EvelynMultiDeviceAgent` (`evelyn_multi_device_agent.js`) | Simultaneous multi-core CPU + multi-GPU (`cuda:0..N-1` / WebGPU) Evelyn massive inference, CPU Evelyn + GPU peer/HTTP models, and full-spectrum CPU Evelyn + GPU Evelyn + GPU specialists with speculative draft verification, confidence-weighted logit fusion, and execution-verified repair |
| `EvelynMatrixGui` (`evelyn_matrix_gui.js`, `evelyn_matrix_gui.html`) | Interactive Matrix Chat & System Resources GUI: switch between all 6 CPU/Multi-GPU execution options at will, view live CPU/RAM/GPU VRAM gauges, and control context via text fields + sliders with live Max Context readout |

Open `how_to_make_evelyn.html` (a double click, no Node) for the interactive inference labs, 8-week plan, full module map, and build/deploy recipes; see also `../HOW_TO_MAKE_EVELYN.md`. Open `test_browser.html?auto` to run the browser checks; `node test\test_infer_gateway.js`, `node test\test_magnitude_overmind.js`, `node test\evelyn_upgrade_tests.js` and `node test\evelyn_phase2_tests.js` run the rest.

`evelyn_proto.js` is the driver used by `tests/run_conformance.js`; run `node evelyn_proto.js script.txt` to see one result line per command.
