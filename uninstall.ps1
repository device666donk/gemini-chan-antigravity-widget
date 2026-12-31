# Cleanly uninstalls Gemini-chan Antigravity Widget from Antigravity plugins
param([switch]$PurgeData)

$ErrorActionPreference = 'Stop'

# Stop running floating widget if active
Get-Process -Name 'GeminiWidget' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue

# Remove optional Windows Startup shortcut if present
$lnkPath = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Startup\GeminiChanWidget.lnk'
if (Test-Path $lnkPath) {
    Remove-Item $lnkPath -Force -ErrorAction SilentlyContinue
    Write-Host "已移除 Windows 开机自启快捷方式: $lnkPath" -ForegroundColor Green
}

$targetDir = Join-Path $env:USERPROFILE '.gemini\config\plugins\gemini-chan-widget'
if (Test-Path $targetDir) {
    Remove-Item $targetDir -Recurse -Force
    Write-Host "已卸载插件目录: $targetDir" -ForegroundColor Green
} else {
    Write-Host "插件目录不存在，无需卸载: $targetDir" -ForegroundColor Yellow
}

if ($PurgeData) {
    $dataDir = Join-Path $env:LOCALAPPDATA 'GeminiChanWidget'
    if (Test-Path $dataDir) {
        Remove-Item $dataDir -Recurse -Force
        Write-Host "已清理本地缓存与设置: $dataDir" -ForegroundColor Green
    }
}
