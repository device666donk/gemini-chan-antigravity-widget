' Silent launcher for Gemini-chan Antigravity Desktop Widget (no console window)
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh  = CreateObject("WScript.Shell")

rootDir = fso.GetParentFolderName(WScript.ScriptFullName)
exePath = rootDir & "\app\GeminiWidget.exe"

If Not fso.FileExists(exePath) Then
    sh.Run "powershell.exe -NoProfile -ExecutionPolicy Bypass -File """ & rootDir & "\build.ps1"" -Launch", 0, False
Else
    sh.Run """" & exePath & """", 1, False
End If
