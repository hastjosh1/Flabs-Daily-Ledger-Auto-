' start-ledger-hidden.vbs — launch the Daily Ledger server with NO visible
' window. Used by the Windows autostart shortcut so the "sleeping server"
' comes up on login and just runs in the background.
' To stop it later: Task Manager -> Details -> node.exe -> End task, or reboot.
Set oShell = CreateObject("WScript.Shell")
Set oFSO = CreateObject("Scripting.FileSystemObject")
sHere = oFSO.GetParentFolderName(WScript.ScriptFullName)
oShell.CurrentDirectory = sHere & "\flabs-fetch"
' 0 = hidden window, False = don't wait for it to exit
oShell.Run "node server.js", 0, False
