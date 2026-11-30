@echo off
setlocal
cd /d "%~dp0"
if not exist out mkdir out

where cl >nul 2>nul
if not errorlevel 1 goto msvc_build

where gcc >nul 2>nul
if not errorlevel 1 goto gcc_build

set "VCVARS="
set "PF=%ProgramFiles%"
set "PF86=%ProgramFiles(x86)%"
for %%E in (Community Professional Enterprise BuildTools) do (
  if not defined VCVARS if exist "%PF%\Microsoft Visual Studio\2022\%%E\VC\Auxiliary\Build\vcvars64.bat" set "VCVARS=%PF%\Microsoft Visual Studio\2022\%%E\VC\Auxiliary\Build\vcvars64.bat"
  if not defined VCVARS if exist "%PF86%\Microsoft Visual Studio\2022\%%E\VC\Auxiliary\Build\vcvars64.bat" set "VCVARS=%PF86%\Microsoft Visual Studio\2022\%%E\VC\Auxiliary\Build\vcvars64.bat"
  if not defined VCVARS if exist "%PF86%\Microsoft Visual Studio\18\%%E\VC\Auxiliary\Build\vcvars64.bat" set "VCVARS=%PF86%\Microsoft Visual Studio\18\%%E\VC\Auxiliary\Build\vcvars64.bat"
)
if defined VCVARS (
  call "%VCVARS%" >nul
  goto msvc_build
)

echo Neither cl.exe nor gcc.exe found.
exit /b 1

:msvc_build
echo === Building All 23 Sovereign C99/C11 Machine-Code Binaries via MSVC cl.exe ===
set "CFLAGS=/nologo /O2 /std:c11 /D_CRT_SECURE_NO_WARNINGS /Foout\"
set "EMB_FLAG="
if exist kaizo_portable_embedded.h set "EMB_FLAG=/DKAIZO_HAS_EMBEDDED_HTML"

cl %CFLAGS% /Feout\bin_roy3_matrix.exe             roy3_matrix.c                     || exit /b 1
cl %CFLAGS% /Feout\bin_tmath_core.exe              tmath_core.c                      || exit /b 1
cl %CFLAGS% /Feout\bin_tvec_native.exe             tvec_native.c                     || exit /b 1
cl %CFLAGS% /Feout\bin_kaizo_native.exe            kaizo_native.c           ws2_32.lib || exit /b 1
cl %CFLAGS% /Feout\bin_kaizo_master.exe            kaizo_master_native.c    ws2_32.lib || exit /b 1
cl %CFLAGS% /Feout\bin_gap1_realtime.exe           gap1_realtime_creative.c          || exit /b 1
cl %CFLAGS% /Feout\bin_gap2_cinema.exe             gap2_cinema_pbr.c                 || exit /b 1
cl %CFLAGS% /Feout\bin_gap3_repair.exe             gap3_repair_rag.c                 || exit /b 1
cl %CFLAGS% /Feout\bin_gap5_lab.exe                gap5_autoresearch_videogame.c     || exit /b 1
cl %CFLAGS% /Feout\bin_gap6_core.exe               gap6_transformer_containers_fec.c || exit /b 1
cl %CFLAGS% /Feout\bin_gap8_recomp.exe             gap8_recomp_and_book_cinema.c     || exit /b 1
cl %CFLAGS% /Feout\bin_gap9_sync.exe               gap9_sync_and_guards.c            || exit /b 1
cl %CFLAGS% /Feout\bin_gap10_alien.exe             gap10_alien_cs_retro_to_modern.c  || exit /b 1
cl %CFLAGS% /Feout\bin_security_shield.exe         kaizo_security_shield.c           || exit /b 1
cl %CFLAGS% /Feout\bin_device_bastion.exe          device_bastion.c                  || exit /b 1
cl %CFLAGS% /Feout\bin_online_sentinel.exe         online_sentinel.c                 || exit /b 1
cl %CFLAGS% /Feout\bin_fortress_srv.exe            kaizo_fortress_native.c  ws2_32.lib || exit /b 1
cl %CFLAGS% /Feout\bin_pantheon_v8.exe             pantheon12_mainstreet_swarm.c ws2_32.lib || exit /b 1
cl %CFLAGS% /Feout\bin_pantheon_v9.exe             swarm_crossbar_and_shelf.c ws2_32.lib || exit /b 1
cl %CFLAGS% /Feout\bin_omega_patch.exe             omega_hardening_patch.c           || exit /b 1
cl %CFLAGS% %EMB_FLAG% /Feout\bin_kaizo_titanium.exe kaizo_titanium_server_simd.c ws2_32.lib || exit /b 1
cl %CFLAGS% /Feout\bin_kaizo_hyperbus.exe          kaizo_hyperbus_gpu_ram.c          || exit /b 1
cl %CFLAGS% /Feout\bin_kaizo_chrono.exe            kaizo_chrono_engine.c             || exit /b 1
echo === Built All 23 Native Windows Executables into out\ ===
exit /b 0

:gcc_build
echo === Building All 23 Sovereign C99 Machine-Code Binaries via GCC ===
set "CFLAGS=-O3 -std=c99"
set "EMB_FLAG="
if exist kaizo_portable_embedded.h set "EMB_FLAG=-DKAIZO_HAS_EMBEDDED_HTML"

gcc %CFLAGS% roy3_matrix.c                     -o out\bin_roy3_matrix.exe     -lm        || exit /b 1
gcc %CFLAGS% tmath_core.c                      -o out\bin_tmath_core.exe      -lm        || exit /b 1
gcc %CFLAGS% tvec_native.c                     -o out\bin_tvec_native.exe     -lm        || exit /b 1
gcc %CFLAGS% kaizo_native.c                    -o out\bin_kaizo_native.exe    -lws2_32 -lm || exit /b 1
gcc %CFLAGS% kaizo_master_native.c             -o out\bin_kaizo_master.exe    -lws2_32 -lm || exit /b 1
gcc %CFLAGS% gap1_realtime_creative.c          -o out\bin_gap1_realtime.exe   -lm        || exit /b 1
gcc %CFLAGS% gap2_cinema_pbr.c                 -o out\bin_gap2_cinema.exe     -lm        || exit /b 1
gcc %CFLAGS% gap3_repair_rag.c                 -o out\bin_gap3_repair.exe     -lm        || exit /b 1
gcc %CFLAGS% gap5_autoresearch_videogame.c     -o out\bin_gap5_lab.exe        -lm        || exit /b 1
gcc %CFLAGS% gap6_transformer_containers_fec.c -o out\bin_gap6_core.exe       -lm        || exit /b 1
gcc %CFLAGS% gap8_recomp_and_book_cinema.c     -o out\bin_gap8_recomp.exe     -lm        || exit /b 1
gcc %CFLAGS% gap9_sync_and_guards.c            -o out\bin_gap9_sync.exe                  || exit /b 1
gcc %CFLAGS% gap10_alien_cs_retro_to_modern.c  -o out\bin_gap10_alien.exe                || exit /b 1
gcc %CFLAGS% kaizo_security_shield.c           -o out\bin_security_shield.exe -lm        || exit /b 1
gcc %CFLAGS% device_bastion.c                  -o out\bin_device_bastion.exe             || exit /b 1
gcc %CFLAGS% online_sentinel.c                 -o out\bin_online_sentinel.exe            || exit /b 1
gcc %CFLAGS% kaizo_fortress_native.c           -o out\bin_fortress_srv.exe    -lws2_32 -lm || exit /b 1
gcc %CFLAGS% pantheon12_mainstreet_swarm.c     -o out\bin_pantheon_v8.exe     -lws2_32 -lm || exit /b 1
gcc %CFLAGS% swarm_crossbar_and_shelf.c        -o out\bin_pantheon_v9.exe     -lws2_32 -lm || exit /b 1
gcc %CFLAGS% omega_hardening_patch.c           -o out\bin_omega_patch.exe     -lm        || exit /b 1
gcc %CFLAGS% %EMB_FLAG% kaizo_titanium_server_simd.c -o out\bin_kaizo_titanium.exe -lws2_32 -lm || exit /b 1
gcc %CFLAGS% kaizo_hyperbus_gpu_ram.c          -o out\bin_kaizo_hyperbus.exe  -lm        || exit /b 1
gcc %CFLAGS% kaizo_chrono_engine.c             -o out\bin_kaizo_chrono.exe               || exit /b 1
echo === Built All 23 Native Windows Executables into out\ ===
exit /b 0
