# Removes the user-level Windows Scheduled Task for GateTrack Auto-Sync.
# Zero administrator privileges required.

[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'

$TaskName = 'GateTrack Auto-Sync'
$existing = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if ($existing) {
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
    Write-Host "[GCC] Removed scheduled task: $TaskName" -ForegroundColor Green
} else {
    Write-Host "[GCC] No scheduled task found named: $TaskName" -ForegroundColor Yellow
}
