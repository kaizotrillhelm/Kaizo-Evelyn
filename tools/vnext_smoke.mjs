/* Local smoke for the 75/25 factory. No download. No GPU.
   A full pretrain starts only after EVELYN_DATA_DISK is set, and even then this file only prints the command. */
import { contaminates, HELD } from "./decontam_13gram.mjs";

var bad = contaminates("build the web_landing page", HELD);
var good = contaminates("Explain gravity in one sentence, then write function add(a,b){return a+b}", HELD);
if (!bad) { console.log("held-out name was not caught"); process.exit(1); }
if (good) { console.log("mixed lesson was flagged: " + good); process.exit(1); }
var disk = process.env.EVELYN_DATA_DISK || "";
console.log("smoke ok");
console.log("mix 75 English / 25 JavaScript");
console.log("vocab 4096 lean/flagship, 8192 knowledge key");
console.log("disk " + (disk || "not set - no FineWeb, Stack, or weight download"));
console.log("stage1 python tools/train_roy3.py pairs.jsonl out.roy3 --protocol-only");
console.log("stage2 same file with --var-ctx 512,1024,2048,4096 --rope-base 100000");
console.log("stage3 python tools/train_lora_rlvr.py traces.jsonl --base local --grpo --tlora-out cart.tlora");
console.log("cartridges en_tutor_kids, en_tutor_adult, js_skeleton, js_holes, js_repair");
console.log("studio cartridges director_story, dp_lighting_look, studio_api_bridge, threejs_holes, gross_fixer, director_collab");
