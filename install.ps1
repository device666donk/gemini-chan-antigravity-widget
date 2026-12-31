# Installs Gemini-chan Antigravity Widget into the update-safe official Antigravity plugin folder:
#   %USERPROFILE%\.gemini\config\plugins\gemini-chan-widget
# Because we never patch Antigravity's app.asar or installation directory,
# official Antigravity updates will NOT remove or break this plugin.
param([switch]$SkipBuild, [switch]$LaunchWidget, [switch]$EnableStartup)

$ErrorActionPreference = 'Stop'

$root = $PSScriptRoot
$targetDir = Join-Path $env:USERPROFILE '.gemini\config\plugins\gemini-chan-widget'

if (-not $SkipBuild) {
    Write-Host '[1/4] 正在编译 Windows 悬浮桌面挂件 (GeminiWidget.exe)...' -ForegroundColor Cyan
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $root 'build.ps1')
    if ($LASTEXITCODE -ne 0) { throw '编译 GeminiWidget.exe 失败' }
}

# Stop running floating widget before overwriting exe so replacement always succeeds
Get-Process -Name 'GeminiWidget' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 300

Write-Host "[2/4] 正在安装到反重力官方隔离插件目录（更新不消失）: $targetDir" -ForegroundColor Cyan
New-Item -ItemType Directory -Force $targetDir | Out-Null

$copyItems = @(
    'plugin.json',
    'hooks.json',
    'mcp_config.json',
    'README.md',
    'LICENSE',
    'build.ps1',
    'start-widget.vbs',
    'assets',
    'data',
    'scripts',
    'sidecars',
    'skills',
    'app'
)

foreach ($item in $copyItems) {
    $src = Join-Path $root $item
    if (Test-Path $src) {
        $dst = Join-Path $targetDir $item
        if (Test-Path $src -PathType Container) {
            New-Item -ItemType Directory -Force $dst | Out-Null
            Copy-Item (Join-Path $src '*') -Destination $dst -Recurse -Force
        } else {
            Copy-Item $src -Destination $dst -Force
        }
    }
}

Write-Host '[3/4] 正在校验抗更新持久化数据目录 (%LOCALAPPDATA%\GeminiChanWidget)...' -ForegroundColor Cyan
$dataDir = Join-Path $env:LOCALAPPDATA 'GeminiChanWidget'
New-Item -ItemType Directory -Force $dataDir | Out-Null

if ($EnableStartup) {
    $startupDir = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Startup'
    $lnkPath = Join-Path $startupDir 'GeminiChanWidget.lnk'
    $ws = New-Object -ComObject WScript.Shell
    $sc = $ws.CreateShortcut($lnkPath)
    $sc.TargetPath = Join-Path $targetDir 'start-widget.vbs'
    $sc.WorkingDirectory = $targetDir
    $sc.IconLocation = (Join-Path $targetDir 'app\GeminiWidget.ico') + ',0'
    $sc.Description = 'Gemini 娘反重力挂件（更新免疫持久运行）'
    $sc.Save()
    Write-Host "  ✓ 已写入 Windows 登录自启快捷方式: $lnkPath" -ForegroundColor Green
}

Write-Host '[4/4] 安装完成！' -ForegroundColor Green
Write-Host ''
Write-Host '🛡️ 为什么 Antigravity 更新后不会消失：' -ForegroundColor Cyan
Write-Host '  • 零 app.asar / 主程序二进制注入，全部文件驻留在官方插件目录 ~/.gemini/config/plugins/gemini-chan-widget'
Write-Host '  • 设置、好感度、人设、坐标与 24h 曲线独立持久化在 %LOCALAPPDATA%\GeminiChanWidget'
Write-Host '  • 每次 Antigravity 更新重启后，官方 Sidecar 会自动启动、无感接管本地端口并自动唤醒桌面挂件'
Write-Host ''
Write-Host '下一步：' -ForegroundColor Yellow
Write-Host '  1. 在 Antigravity 打开「Customizations / Plugins」，确认「Gemini 娘反重力挂件」已启用（首次安装如未显示，请刷新或重启 Antigravity）。'
Write-Host '  2. 以后 Antigravity 任意版本更新均无需重新打补丁或重装！'

if ($LaunchWidget) {
    Start-Process -FilePath (Join-Path $targetDir 'app\GeminiWidget.exe')
}
