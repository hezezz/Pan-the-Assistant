Set WshShell = CreateObject("WScript.Shell")
WshShell.CurrentDirectory = "c:\Pan the Assistant"
WshShell.Run """c:\Pan the Assistant\node_modules\electron\dist\electron.exe"" ""c:\Pan the Assistant\src\desktop\main.mjs""", 1, False
