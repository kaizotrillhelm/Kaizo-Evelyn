@echo off
cd /d "%~dp0"
echo Starting Evelyn Matrix Chat & Live System Resource GUI Server on http://127.0.0.1:8787 ...
node tools\evelyn_gui_server.js --port 8787 --open
