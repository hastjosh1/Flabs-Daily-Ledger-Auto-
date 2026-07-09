@echo off
title Get Today's Sheet
cd /d "%~dp0flabs-fetch"
node fetch-today.js
if %errorlevel%==0 (
  start "" "%~dp0DailyLedger.html"
) else (
  echo.
  echo Something went wrong - read the message above.
  pause
)
