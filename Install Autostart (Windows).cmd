@echo off
rem ============================================================
rem  Install the Daily Ledger server to start automatically on
rem  Windows login (runs hidden in the background).
rem  Re-run any time; it just overwrites the Startup shortcut.
rem  To UNINSTALL: run "Uninstall Autostart (Windows).cmd".
rem ============================================================
setlocal
set "VBS=%~dp0start-ledger-hidden.vbs"

powershell -NoProfile -Command ^
  "$s=(New-Object -ComObject WScript.Shell).CreateShortcut([Environment]::GetFolderPath('Startup')+'\Daily Ledger Server.lnk');" ^
  "$s.TargetPath='wscript.exe';" ^
  "$s.Arguments='\"%VBS%\"';" ^
  "$s.WorkingDirectory='%~dp0';" ^
  "$s.WindowStyle=7;" ^
  "$s.Description='Daily Ledger always-on server';" ^
  "$s.Save()"

if %errorlevel%==0 (
  echo.
  echo Done. The Daily Ledger server will now start automatically when you log in.
  echo It is running hidden in the background - open http://localhost:8787/ any time.
  echo Starting it now as well...
  wscript "%VBS%"
) else (
  echo.
  echo Could not create the Startup shortcut. Try running this file as Administrator.
)
echo.
pause
endlocal
