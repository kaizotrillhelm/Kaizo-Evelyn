@echo off
rem Builds the C edition with Visual Studio's compiler. Run from the c folder.
rem   build.bat           builds evelyn.exe, evelyn_proto.exe, evelyn_test.exe, evelyn_metal.exe into .\out
rem                       (and evelyn_metal_x86.exe when 32-bit x86 tools are installed)
rem Other compilers: see the Makefile (gcc or any C89 compiler).
setlocal
if not exist out mkdir out

set "VCVARS="
set "VCVARS32="
set "PF=%ProgramFiles%"
set "PF86=%ProgramFiles(x86)%"
for %%E in (Community Professional Enterprise BuildTools) do (
  if not defined VCVARS if exist "%PF%\Microsoft Visual Studio\2022\%%E\VC\Auxiliary\Build\vcvars64.bat" set "VCVARS=%PF%\Microsoft Visual Studio\2022\%%E\VC\Auxiliary\Build\vcvars64.bat"
  if not defined VCVARS if exist "%PF86%\Microsoft Visual Studio\2022\%%E\VC\Auxiliary\Build\vcvars64.bat" set "VCVARS=%PF86%\Microsoft Visual Studio\2022\%%E\VC\Auxiliary\Build\vcvars64.bat"
  if not defined VCVARS if exist "%PF86%\Microsoft Visual Studio\18\%%E\VC\Auxiliary\Build\vcvars64.bat" set "VCVARS=%PF86%\Microsoft Visual Studio\18\%%E\VC\Auxiliary\Build\vcvars64.bat"
  if not defined VCVARS32 if exist "%PF%\Microsoft Visual Studio\2022\%%E\VC\Auxiliary\Build\vcvars32.bat" set "VCVARS32=%PF%\Microsoft Visual Studio\2022\%%E\VC\Auxiliary\Build\vcvars32.bat"
  if not defined VCVARS32 if exist "%PF86%\Microsoft Visual Studio\2022\%%E\VC\Auxiliary\Build\vcvars32.bat" set "VCVARS32=%PF86%\Microsoft Visual Studio\2022\%%E\VC\Auxiliary\Build\vcvars32.bat"
  if not defined VCVARS32 if exist "%PF86%\Microsoft Visual Studio\18\%%E\VC\Auxiliary\Build\vcvars32.bat" set "VCVARS32=%PF86%\Microsoft Visual Studio\18\%%E\VC\Auxiliary\Build\vcvars32.bat"
)

if defined VCVARS32 (
  if not exist out\x86 mkdir out\x86
  cmd /s /c ""%VCVARS32%" >nul && cl /nologo /O2 /W3 /D_CRT_SECURE_NO_WARNINGS /Foout\x86\ /Feout\evelyn_metal_x86.exe evelyn_metal.c evelyn_roy3.c evelyn_roy3_ext.c evelyn_x86_jit.c evelyn_cpuid.c ws2_32.lib" >nul 2>nul
)

where cl >nul 2>nul
if not errorlevel 1 goto compile
if not defined VCVARS goto nocl
call "%VCVARS%" >nul

:compile
set CFLAGS=/nologo /O2 /W3 /D_CRT_SECURE_NO_WARNINGS /Foout\
cl %CFLAGS% /Feout\evelyn.exe       evelyn_cli.c evelyn.c   || exit /b 1
cl %CFLAGS% /Feout\evelyn_proto.exe evelyn_proto.c evelyn.c || exit /b 1
cl %CFLAGS% /Feout\evelyn_test.exe  evelyn_test.c evelyn.c  || exit /b 1
cl %CFLAGS% /Feout\evelyn_metal.exe evelyn_metal.c evelyn_roy3.c evelyn_roy3_ext.c evelyn_x86_jit.c evelyn_cpuid.c ws2_32.lib || exit /b 1
cl %CFLAGS% /Feout\evelyn_metal_test.exe evelyn_metal_test.c evelyn_roy3.c evelyn_roy3_ext.c evelyn_x86_jit.c evelyn_cpuid.c || exit /b 1

echo built into out\
exit /b 0

:nocl
echo cl.exe not found. Open a Developer Command Prompt, or use the Makefile with gcc.
exit /b 1
