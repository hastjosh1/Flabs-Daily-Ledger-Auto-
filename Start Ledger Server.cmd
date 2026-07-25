@echo off
rem ============================================================
rem  Daily Ledger — start the always-on server (Windows)
rem  Serves the ledger at http://localhost:8787/ , auto-polls
rem  Flabs for new patients, and pushes them into open ledgers.
rem  Leave this window open. Close it to stop the server.
rem ============================================================
title Daily Ledger Server
cd /d "%~dp0flabs-fetch"

rem open the ledger in the default browser a moment after the server binds
start "" /min cmd /c "timeout /t 2 >nul & start "" http://localhost:8787/"

node server.js

echo.
echo Server stopped. Press any key to close.
pause >nul
