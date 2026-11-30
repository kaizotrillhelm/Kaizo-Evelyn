#!/bin/sh
set -e
cd "$(dirname "$0")"
mkdir -p out
CC="${CC:-gcc}"
CFLAGS="-O3 -std=c99"
EMB_FLAG=""
if [ -f kaizo_portable_embedded.h ]; then
  EMB_FLAG="-DKAIZO_HAS_EMBEDDED_HTML"
fi
echo "=== Building All 23 Sovereign C99 Machine-Code Binaries (Zero Node.js) ==="
$CC $CFLAGS roy3_matrix.c                     -o out/bin_roy3_matrix     -lm
$CC $CFLAGS tmath_core.c                      -o out/bin_tmath_core      -lm
$CC $CFLAGS tvec_native.c                     -o out/bin_tvec_native     -lm
$CC $CFLAGS kaizo_native.c                    -o out/bin_kaizo_native    -lm
$CC $CFLAGS kaizo_master_native.c             -o out/bin_kaizo_master    -lm
$CC $CFLAGS gap1_realtime_creative.c          -o out/bin_gap1_realtime   -lm
$CC $CFLAGS gap2_cinema_pbr.c                 -o out/bin_gap2_cinema     -lm
$CC $CFLAGS gap3_repair_rag.c                 -o out/bin_gap3_repair     -lm
$CC $CFLAGS gap5_autoresearch_videogame.c     -o out/bin_gap5_lab        -lm
$CC $CFLAGS gap6_transformer_containers_fec.c -o out/bin_gap6_core       -lm
$CC $CFLAGS gap8_recomp_and_book_cinema.c     -o out/bin_gap8_recomp     -lm
$CC $CFLAGS gap9_sync_and_guards.c            -o out/bin_gap9_sync
$CC $CFLAGS gap10_alien_cs_retro_to_modern.c  -o out/bin_gap10_alien
$CC $CFLAGS kaizo_security_shield.c           -o out/bin_security_shield -lm
$CC $CFLAGS device_bastion.c                  -o out/bin_device_bastion
$CC $CFLAGS online_sentinel.c                 -o out/bin_online_sentinel
$CC $CFLAGS kaizo_fortress_native.c           -o out/bin_fortress_srv    -lm
$CC $CFLAGS pantheon12_mainstreet_swarm.c     -o out/bin_pantheon_v8     -lm
$CC $CFLAGS swarm_crossbar_and_shelf.c        -o out/bin_pantheon_v9     -lm
$CC $CFLAGS omega_hardening_patch.c           -o out/bin_omega_patch     -lm
$CC $CFLAGS $EMB_FLAG kaizo_titanium_server_simd.c -o out/bin_kaizo_titanium -lm
$CC $CFLAGS kaizo_hyperbus_gpu_ram.c          -o out/bin_kaizo_hyperbus  -lm
$CC $CFLAGS kaizo_chrono_engine.c             -o out/bin_kaizo_chrono
echo "=== Built All 23 Native Binaries into out/ ==="
