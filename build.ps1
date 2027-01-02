# Builds app\GeminiWidget.exe using Windows' built-in .NET Framework 4.x C# compiler (zero SDK dependencies).
param([switch]$Launch)

$ErrorActionPreference = 'Stop'

$fw  = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319"
$wpf = "$fw\WPF"
$csc = Join-Path $fw 'csc.exe'

if (-not (Test-Path $csc)) {
    throw "未找到 .NET Framework 4.x 编译器: $csc"
}

$appDir = Join-Path $PSScriptRoot 'app'
$outExe = Join-Path $appDir 'GeminiWidget.exe'
$icoOut = Join-Path $appDir 'GeminiWidget.ico'

# Generate multi-size Windows ICO from Gemini-chan sticker (love.png -> roger.png fallback)
Add-Type -AssemblyName System.Drawing
$stickerSrc = Join-Path $PSScriptRoot 'assets\stickers\love.png'
if (-not (Test-Path $stickerSrc)) { $stickerSrc = Join-Path $PSScriptRoot 'assets\stickers\roger.png' }

if (Test-Path $stickerSrc) {
    $srcBmp = [System.Drawing.Image]::FromFile($stickerSrc)
    try {
        $pngs = foreach ($sz in 16, 24, 32, 48, 64, 128, 256) {
            $bmp = New-Object System.Drawing.Bitmap $sz, $sz
            $g = [System.Drawing.Graphics]::FromImage($bmp)
            $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
            $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
            $g.Clear([System.Drawing.Color]::Transparent)
            $g.DrawImage($srcBmp, 0, 0, $sz, $sz)
            $ms = New-Object System.IO.MemoryStream
            $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
            $g.Dispose(); $bmp.Dispose()
            , @($sz, $ms.ToArray())
        }
        $bw = New-Object System.IO.BinaryWriter ([System.IO.File]::Create($icoOut))
        try {
            $bw.Write([int16]0); $bw.Write([int16]1); $bw.Write([int16]$pngs.Count)
            $offset = 6 + 16 * $pngs.Count
            foreach ($p in $pngs) {
                $b = if ($p[0] -ge 256) { [byte]0 } else { [byte]$p[0] }
                $bw.Write($b); $bw.Write($b); $bw.Write([byte]0); $bw.Write([byte]0)
                $bw.Write([int16]1); $bw.Write([int16]32)
                $bw.Write([int]$p[1].Length); $bw.Write([int]$offset)
                $offset += $p[1].Length
            }
            foreach ($p in $pngs) { $bw.Write([byte[]]$p[1]) }
        } finally { $bw.Close() }
    } finally { $srcBmp.Dispose() }
}

$refs = @(
    "$wpf\PresentationFramework.dll",
    "$wpf\PresentationCore.dll",
    "$wpf\WindowsBase.dll",
    "$fw\System.Xaml.dll",
    "$fw\System.Xml.dll",
    "$fw\System.Core.dll",
    "$fw\System.Drawing.dll",
    "$fw\System.Windows.Forms.dll",
    "$fw\System.Web.Extensions.dll"
) | ForEach-Object { "/r:$_" }

$sources = @(
    (Join-Path $appDir 'Models.cs'),
    (Join-Path $appDir 'GeminiRig25D.cs'),
    (Join-Path $appDir 'ThemeAndVisuals.cs'),
    (Join-Path $appDir 'AntigravityWindowTracker.cs'),
    (Join-Path $appDir 'WidgetWindow.cs'),
    (Join-Path $appDir 'Program.cs')
)

$cscArgs = @('/nologo', '/codepage:65001', '/target:winexe', '/optimize', "/out:$outExe")
$cscArgs += "/resource:$(Join-Path $PSScriptRoot 'assets\gemini-rig.svg'),gemini-rig.svg"
$cscArgs += "/resource:$(Join-Path $PSScriptRoot 'data\rig-poses.json'),rig-poses.json"
$catHeadPath = Join-Path $PSScriptRoot 'assets\gemini-cat-head.png'
if (Test-Path $catHeadPath) { $cscArgs += "/resource:$catHeadPath,gemini-cat-head.png" }
$manifestPath = Join-Path $appDir 'GeminiWidget.manifest'
if (Test-Path $manifestPath) { $cscArgs += "/win32manifest:$manifestPath" }
if (Test-Path $icoOut) { $cscArgs += "/win32icon:$icoOut" }
$cscArgs += $refs
$cscArgs += $sources

& $csc @cscArgs
if ($LASTEXITCODE -ne 0) {
    throw "csc.exe 编译失败 (ExitCode=$LASTEXITCODE)"
}

Write-Host "Built successfully: $outExe" -ForegroundColor Green

if ($Launch) {
    Start-Process -FilePath $outExe
}
