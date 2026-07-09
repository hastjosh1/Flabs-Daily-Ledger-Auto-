@echo off
title Get Today's Sheet
cd /d "%~dp0flabs-fetch"
node fetch-today.js
if %errorlevel%==0 (
  rem Start the live-fetch server fully hidden (no window, no taskbar entry).
  rem To stop it later: Task Manager -> node.exe, or restart the PC.
  powershell -NoProfile -WindowStyle Hidden -Command "Start-Process -FilePath node -ArgumentList 'server.js' -WorkingDirectory '%~dp0flabs-fetch' -WindowStyle Hidden"
  start "" "%~dp0DailyLedger.html"
) else (
  echo.
  echo Something went wrong - read the message above.
  pause
)
