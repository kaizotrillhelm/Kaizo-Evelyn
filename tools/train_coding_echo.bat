@echo off
REM train_coding_echo.bat — build corpus, vocab, then train coding Echo
setlocal
cd /d "%~dp0\.."
if not exist "data\coding_corpus\pairs.jsonl" (
  echo Building coding corpus...
  node tools\build_coding_corpus.mjs
  if errorlevel 1 exit /b 1
)
if not exist "data\coding_corpus\vocab.json" (
  echo Training coding vocab...
  node tools\train_coding_vocab.mjs
  if errorlevel 1 exit /b 1
)
echo Training coding Echo (PyTorch via arbiter when available; JS fallback on failure)...
node tools\train_coding_echo.mjs %*
if errorlevel 1 (
  echo PyTorch path failed; running JS fallback...
  node tools\train_coding_echo_js.mjs
  exit /b %ERRORLEVEL%
)
endlocal
