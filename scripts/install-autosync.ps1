# Installs a user-level Windows Scheduled Task that silently keeps the local
# main checkout, dist/dist-server builds, and :3001 server synced with origin/main.
# Zero administrator privileges required.

[CmdletBinding()]
param(
    [ValidateRange(1, 1440)]
    [int]$IntervalMinutes = 5,
    [switch]$StartNow
)

$ErrorActionPreference = 'Stop'

$TaskName = 'GateTrack Auto-Sync'
$RepoRoot = Split-Path -Parent $PSScriptRoot
$VbsPath = Join-Path $PSScriptRoot 'launch-sync-hidden.vbs'
$SyncScriptPath = Join-Path $PSScriptRoot 'sync-local.ps1'

if (-not (Test-Path -LiteralPath $VbsPath)) {
    throw "Missing hidden sync wrapper: $VbsPath"
}
if (-not (Test-Path -LiteralPath $SyncScriptPath)) {
    throw "Missing sync script: $SyncScriptPath"
}

$WScriptExe = Join-Path $env:SystemRoot 'System32\wscript.exe'
$ActionArgs = '"' + $VbsPath + '"'
$CurrentUser = if ($env:USERDOMAIN) { "$env:USERDOMAIN\$env:USERNAME" } else { $env:USERNAME }

$Action = New-ScheduledTaskAction -Execute $WScriptExe -Argument $ActionArgs -WorkingDirectory $RepoRoot
$RepeatTrigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes $IntervalMinutes)
$Settings = New-ScheduledTaskSettingsSet `
    -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries `
    -StartWhenAvailable `
    -ExecutionTimeLimit (New-TimeSpan -Minutes 10) `
    -MultipleInstances IgnoreNew

Register-ScheduledTask `
    -TaskName $TaskName `
    -Action $Action `
    -Trigger $RepeatTrigger `
    -Settings $Settings `
    -User $CurrentUser `
    -Description "Silently syncs GateTrack main branch with origin/main every $IntervalMinutes minutes when clean on main." `
    -Force | Out-Null

Write-Host "[GCC] Scheduled task installed: $TaskName" -ForegroundColor Green
Write-Host "      Repo: $RepoRoot"
Write-Host "      User: $CurrentUser"
Write-Host "      Interval: every $IntervalMinutes minute(s) (StartWhenAvailable enabled)"
Write-Host "      Log: $(Join-Path $RepoRoot 'server\data\sync-local.log')"

if ($StartNow) {
    Write-Host "[GCC] Triggering first background sync now..." -ForegroundColor Cyan
    Start-ScheduledTask -TaskName $TaskName
}
