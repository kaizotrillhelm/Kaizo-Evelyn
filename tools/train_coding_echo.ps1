# train_coding_echo.ps1 — build corpus, vocab, train coding Echo
$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..")

if (-not (Test-Path "data\coding_corpus\pairs.jsonl")) {
  Write-Host "Building coding corpus..."
  node tools\build_coding_corpus.mjs
}
if (-not (Test-Path "data\coding_corpus\vocab.json")) {
  Write-Host "Training coding vocab..."
  node tools\train_coding_vocab.mjs
}

Write-Host "Training coding Echo..."
$argsList = $args
try {
  & node tools\train_coding_echo.mjs @argsList
  if ($LASTEXITCODE -ne 0) { throw "train_coding_echo.mjs exit $LASTEXITCODE" }
} catch {
  Write-Host "PyTorch path failed; running JS fallback..."
  & node tools\train_coding_echo_js.mjs
  exit $LASTEXITCODE
}
