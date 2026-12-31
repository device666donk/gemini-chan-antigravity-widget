@echo off
chcp 65001 >nul
echo ====================================================
echo   Gemini 娘反重力挂件 · 一键安装到 Antigravity 插件
echo ====================================================
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" %*
echo.
pause
