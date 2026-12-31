# Run in Windows PowerShell -STA after build.ps1. The widget itself is never launched.
param([string]$OutputDir = (Join-Path $PSScriptRoot 'rig-previews'), [int]$Size = 320,
      [string[]]$Stickers, [double]$LookX = 0, [double]$LookY = 0, [int]$Frames = 30)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationCore,PresentationFramework,WindowsBase
$root = Split-Path $PSScriptRoot
$exe = [Reflection.Assembly]::LoadFrom((Join-Path $root 'app\GeminiWidget.exe'))
$catalog = Get-Content -Raw -Encoding UTF8 (Join-Path $root 'data\rig-poses.json') | ConvertFrom-Json
$poseIds = $catalog.poses.PSObject.Properties.Name
if ($Stickers) {
    # powershell.exe -File passes a comma-separated list as a single string.
    $Stickers = @($Stickers -split ',' | ForEach-Object { $_.Trim() } | Select-Object -Unique)
    foreach ($id in $Stickers) {
        if ($id -cnotin $poseIds) { throw "Unknown pose: $id" }
    }
} else { $Stickers = $poseIds }
New-Item -ItemType Directory -Path $OutputDir -Force | Out-Null
foreach ($id in $Stickers) {
    # Match animation phase across previews and avoid carrying over the last pose's springs.
    $rig = $exe.CreateInstance('GeminiChanWidget.GeminiRig25DControl')
    $rig.Measure([Windows.Size]::new($Size,$Size))
    $rig.Arrange([Windows.Rect]::new(0,0,$Size,$Size))
    $rig.SetPose($id, 'float', 'custom', 0)
    for ($frame=0; $frame -lt $Frames; $frame++) {
        $rig.Advance(1.0/60, $LookX, $LookY, $true, $false)
    }
    $rig.UpdateLayout()
    $bitmap = [Windows.Media.Imaging.RenderTargetBitmap]::new($Size,$Size,96,96,[Windows.Media.PixelFormats]::Pbgra32)
    $bitmap.Render($rig)
    $encoder = [Windows.Media.Imaging.PngBitmapEncoder]::new()
    $encoder.Frames.Add([Windows.Media.Imaging.BitmapFrame]::Create($bitmap))
    $stream = [IO.File]::Create((Join-Path $OutputDir ($id + '.png')))
    try { $encoder.Save($stream) } finally { $stream.Dispose() }
}
Write-Host "Rendered $($Stickers.Count) poses in $OutputDir"
