@echo off
rem Remove the Daily Ledger server autostart shortcut (does NOT stop a
rem currently-running server; reboot or End task node.exe for that).
setlocal
del "%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\Daily Ledger Server.lnk" 2>nul
if exist "%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\Daily Ledger Server.lnk" (
  echo Could not remove the shortcut.
) else (
  echo Autostart removed. The server will no longer start on login.
)
echo.
pause
endlocal
