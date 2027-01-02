# Used by node tests/verify.mjs --desktop with an isolated demo Hub.
param([Parameter(Mandatory=$true)][int]$Port)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationCore,PresentationFramework,WindowsBase
$root = Split-Path $PSScriptRoot
$exe = [Reflection.Assembly]::LoadFrom((Join-Path $root 'app\GeminiWidget.exe'))
$base = "http://127.0.0.1:$Port"
$win = [GeminiChanWidget.WidgetWindow]::new($base,(Join-Path $root 'assets\stickers'))
function Wait-UiFrames([int]$ms) {
  $frame = New-Object System.Windows.Threading.DispatcherFrame
  $timer = New-Object System.Windows.Threading.DispatcherTimer
  $timer.Interval = [TimeSpan]::FromMilliseconds($ms)
  $timer.Add_Tick({$frame.Continue=$false})
  $timer.Start()
  [Windows.Threading.Dispatcher]::PushFrame($frame)
  $timer.Stop()
}
function Read-FieldValue($target,[string]$name) { $target.GetType().GetField($name,'NonPublic,Instance').GetValue($target) }
# Advance detached controls on a fixed clock. No synthetic system mouse events.
$positions = foreach ($fps in 30,60,120) {
  $sample = $exe.CreateInstance('GeminiChanWidget.GeminiRig25DControl')
  for ($frame=1; $frame -le $fps*.3; $frame++) {
    $sample.Advance(1.0/$fps, 2, -.4, $true, $false)
    if ($frame -eq $fps*.1) {
      $lead = (Read-FieldValue $sample 'eyeX').X - (Read-FieldValue $sample 'lookX').X
      if ($lead -le .3) { throw "Eyes should lead the head at $fps Hz" }
    }
  }
  (Read-FieldValue $sample 'lookX').X
}
$spread = $positions | Measure-Object -Maximum -Minimum
if ($spread.Maximum - $spread.Minimum -gt .01) {throw 'Gaze changes with frame rate'}
$sample.SetPose('working', 'work', 'custom', 0)
foreach ($frame in 1..26) { $sample.Advance(1.0/60, 0, 0, $true, $false) }
$wrists = Read-FieldValue $sample 'wrist'
$outfitFrame = (Read-FieldValue $sample 'bones')['outfitFrame']
if ($outfitFrame.Transform.Matrix.OffsetY -ne -56 -or !$outfitFrame.Group.ClipGeometry) { throw 'Missing keyboard occlusion' }
if ($wrists[1].Y - $wrists[0].Y -lt 5) {throw 'Left keystroke failed'}
$before = $wrists[0].CuffAngle
$sample.SetPose('levitate', 'float', 'custom', 0)
if ((Read-FieldValue $sample 'wrist')[0].CuffAngle -ne $before) {throw 'Cuff jump'}
foreach ($sticker in 'headphones','night','quota_full','boba') {
  $sample.SetPose($sticker, 'float', 'custom', 0)
  $sample.Advance(1.0/30, -2, .9, $true, $false)
}
foreach ($frame in 1..40) { $sample.Advance(1.0/60, -2, .9, $true, $false) }
if ((Read-FieldValue $sample 'leaving').Count -ne 0) {throw 'Interrupted blend retained old symbols'}
$joints = Read-FieldValue $sample 'bones'
if (!$joints['ringlets'] -or $joints['ringlets'].Transform.Matrix -ne $joints['head'].Transform.Matrix) {
  throw 'Ringlet roots moved away from the head'
}
if (!$joints['lockL'] -or !$joints['lockR'] -or $joints['lockL'].Transform.Matrix -eq $joints['lockR'].Transform.Matrix) {
  throw 'Missing independent curls'
}
$tip = $joints['props'].Transform.Transform($joints['straw'].Transform.Transform([Windows.Point]::new(158,173)))
$lips = $joints['head'].Transform.Transform($joints['mouth'].Transform.Transform([Windows.Point]::new(157,174)))
if (($tip - $lips).Length -gt .01) {throw 'Straw drift'}
if ($joints['outfitFrame'].Transform.Matrix.OffsetY -ne 0) { throw 'Stale keyboard occlusion' }
# The server may select dizzy for the base mood as well as for the short effect.
# Expiry must restore only the mouth, without restarting the entire pose.
$stamp = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
$sample.SetPose('dizzy', 'shiver', 'interact_poke_many', $stamp)
$joints = Read-FieldValue $sample 'bones'
$hand = $joints['handL']
if ($joints['pokeMouth'].Group.Opacity -ne 1 -or $joints['restMouth'].Group.Opacity -ne 0) { throw 'Missing temporary poke mouth' }
foreach ($frame in 1..68) { $sample.Advance(.05, 0, 0, $true, $false) }
$sample.SetPose('dizzy', 'shiver', 'interact_poke_many', $stamp)
if ((Read-FieldValue $sample 'effect') -or (Read-FieldValue $sample 'id') -ne 'dizzy' -or
    (Read-FieldValue $sample 'slots')['mouth'] -ne 'round' -or
    $joints['restMouth'].Group.Opacity -ne 1 -or $joints['pokeMouth'].Group.Opacity -ne 0 -or
    $joints['handL'] -ne $hand) { throw 'Poke expiry left a stale mouth or restarted the pose' }
$sample.SetPose('dizzy', 'shiver', 'interact_poke_many', ($stamp + 1))
if ($joints['pokeMouth'].Group.Opacity -ne 1) { throw 'Same-sticker repeat poke failed' }
$sample.SetPose('dizzy', 'float', 'custom', ($stamp + 2))
if ($joints['pokeMouth'].Group.Opacity -ne 0 -or $joints['restMouth'].Group.Opacity -ne 1) { throw 'Interrupted poke failed' }
Write-Host 'WPF gaze, typing, cuffs, interruptions, straw alignment and same-pose poke recovery passed'
$win.Left = -15000
$win.Top = -15000
$win.Topmost = $false
$win.Show()
try {
  Wait-UiFrames 850
  $buckets = Read-FieldValue $win 'bucketsContainer'
  if ($buckets.Children.Count -ne 1) { throw "Expected 1 non-duplicate detail bucket, got $($buckets.Children.Count)" }
  $animTimer = Read-FieldValue $win 'animTimer'
  if ($animTimer.IsEnabled) { throw 'animTimer should pause when 2.5D rig is active and no particles exist' }
  # Bubble should stay hidden when expression hasn't changed at startup or on unchanged poll
  $bubbleStack = Read-FieldValue $win 'bubbleStack'
  if ((Read-FieldValue $win 'bubbleVisible') -or $bubbleStack.Visibility -ne [Windows.Visibility]::Hidden -or $bubbleStack.IsHitTestVisible) {
    throw 'Bubble should stay hidden on calm startup when expression has not changed'
  }
  $win.PollAsync($false)
  Wait-UiFrames 450
  if ((Read-FieldValue $win 'bubbleVisible') -or $bubbleStack.Visibility -ne [Windows.Visibility]::Hidden) {
    throw 'Bubble should stay hidden on unchanged poll'
  }
  $rig=Read-FieldValue $win 'rig'
  $png=Read-FieldValue $win 'spriteImage'
  if (!$rig.IsVisible -or $png.IsVisible) { throw 'Initial visibility failed' }
  if ((Read-FieldValue $rig 'id') -ne 'working') {throw 'Bad first pose'}
  $start=Read-FieldValue $rig 'time'
  Wait-UiFrames 500
  $end=Read-FieldValue $rig 'time'
  if ($end -le $start) { throw 'No rendering events' }
  "Elapsed animation time $($end-$start)"
  $win.ToggleRig()
  Wait-UiFrames 450
  $snapshot= [GeminiChanWidget.HubClient]::FetchState($base,$false)
  if ($rig.IsVisible -or !$png.IsVisible -or !$png.Source -or $snapshot.Use25DRig) { throw 'Static toggle failed' }
  if ((Read-FieldValue $rig 'time') -ne $end) {throw 'Idle rendering'}
  Invoke-RestMethod -Method Post -Uri "$base/api/interact" -Body '{"action":"sticker","sticker":"levitate"}' -ContentType 'application/json' | Out-Null
  $win.PollAsync($false)
  Wait-UiFrames 500
  if (!$png.IsVisible -or !$png.Source.UriSource.LocalPath.EndsWith('levitate-portrait.png')) { throw 'Half-body static fallback failed' }
  if (!(Read-FieldValue $win 'bubbleVisible') -or $bubbleStack.Visibility -ne [Windows.Visibility]::Visible) {
    throw 'Bubble should pop up when expression changes'
  }
  # Auto-hide trigger should gracefully fade out and restore Hidden + click-through
  $hideMethod = $win.GetType().GetMethod('HideBubbleAnimated', [Reflection.BindingFlags]'NonPublic,Instance')
  $hideMethod.Invoke($win, $null)
  Wait-UiFrames 480
  if ((Read-FieldValue $win 'bubbleVisible') -or $bubbleStack.Visibility -ne [Windows.Visibility]::Hidden -or $bubbleStack.IsHitTestVisible) {
    throw 'Bubble should auto-hide back to Hidden and click-through after fade-out'
  }
  # Silent idle settle must NOT re-pop the bubble even when sticker changes back to idle
  $silentSnap = [GeminiChanWidget.HubClient]::FetchState($base, $false)
  $silentSnap.Sticker = 'roger'
  $silentSnap.MoodCategory = 'quota_abundant'
  $silentSnap.MoodSilent = $true
  $silentSnap.MoodUpdatedAt = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() + 5000
  $silentSnap.SpeechText = '静默归位不应弹出气泡'
  $applyMethod = $win.GetType().GetMethod('ApplySnapshot', [Reflection.BindingFlags]'NonPublic,Instance')
  $applyMethod.Invoke($win, [object[]]@($silentSnap.PSObject.BaseObject))
  Wait-UiFrames 250
  if ((Read-FieldValue $win 'bubbleVisible') -or $bubbleStack.Visibility -ne [Windows.Visibility]::Hidden) {
    throw 'Silent idle settle should not re-pop the speech bubble'
  }
  Invoke-RestMethod -Method Post -Uri "$base/api/interact" -Body '{"action":"sticker","sticker":"quota_panic"}' -ContentType 'application/json' | Out-Null
  Invoke-RestMethod -Method Post -Uri "$base/api/config" -Body '{"use25DRig":true}' -ContentType 'application/json' | Out-Null
  Wait-UiFrames 2200
  if ((Read-FieldValue $rig 'id') -ne 'quota_panic' -or !$rig.IsVisible -or $png.IsVisible) { throw 'Cross-client sync failed' }
  if (!(Read-FieldValue $win 'bubbleVisible')) { throw 'Remote expression change should pop bubble' }
  $win.TriggerPetInteraction()
  Wait-UiFrames 170
  if ((Read-FieldValue $rig 'id') -ne 'pat_purr') { throw 'Pat failed' }
  if (!(Read-FieldValue $win 'bubbleVisible')) { throw 'Pet interaction should pop bubble' }
  foreach ($i in 1..3) {$win.TriggerPetInteraction(); Wait-UiFrames 160}
  if ((Read-FieldValue $rig 'id') -ne 'dizzy') { throw '4 pet failed' }
  # Hide quota button -> capsule collapses & Gemini cartoon kitten appears; click kitten -> capsule returns & kitten disappears
  $capHost = Read-FieldValue $win 'capsuleHost'
  $catBtn = Read-FieldValue $win 'quotaRestoreCatButton'
  if ($capHost.Visibility -ne [Windows.Visibility]::Visible -or $catBtn.Visibility -ne [Windows.Visibility]::Collapsed) {
    throw 'Initial quota capsule / cartoon cat visibility mismatch'
  }
  $win.SetQuotaHidden($true, $true)
  Wait-UiFrames 300
  if ($capHost.Visibility -ne [Windows.Visibility]::Collapsed -or $catBtn.Visibility -ne [Windows.Visibility]::Visible) {
    throw 'Hide quota did not collapse capsule and show Gemini cartoon cat'
  }
  $snapHidden = [GeminiChanWidget.HubClient]::FetchState($base, $false)
  if ($snapHidden.HideQuota -ne $true) { throw 'HideQuota did not persist to Hub' }
  # Stale Sidecar (null HideQuota in snapshot) must NEVER revert local hidden state!
  $staleSnap = [GeminiChanWidget.HubClient]::FetchState($base, $false)
  $staleSnap.HideQuota = $null
  $applyMethod.Invoke($win, [object[]]@($staleSnap.PSObject.BaseObject))
  Wait-UiFrames 200
  if ($capHost.Visibility -ne [Windows.Visibility]::Collapsed -or $catBtn.Visibility -ne [Windows.Visibility]::Visible) {
    throw 'Stale server snapshot without hideQuota reverted local hidden state'
  }
  $win.SetQuotaHidden($false, $true)
  Wait-UiFrames 300
  if ($capHost.Visibility -ne [Windows.Visibility]::Visible -or $catBtn.Visibility -ne [Windows.Visibility]::Collapsed) {
    throw 'Clicking cartoon cat head did not restore capsule and hide cat head'
  }
  $snapShown = [GeminiChanWidget.HubClient]::FetchState($base, $false)
  if ($snapShown.HideQuota -ne $false) { throw 'Restored HideQuota=false did not persist to Hub' }
  Write-Host 'WPF live window, animation, auto-hiding bubble, fallback, remote sync, pat, 4x poke and hide-quota kitten toggle passed'
} finally { $win.Close() }
