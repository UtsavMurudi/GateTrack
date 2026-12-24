# Removes the user-level Windows Startup shortcut for GATE Command Center.
# Zero administrator privileges required.

[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'

$StartupDir = [Environment]::GetFolderPath('Startup')
$ShortcutPath = Join-Path $StartupDir 'GATE Command Center.lnk'

if (Test-Path -LiteralPath $ShortcutPath) {
    Remove-Item -LiteralPath $ShortcutPath -Force
    Write-Host "[GCC] Removed autostart shortcut:" -ForegroundColor Green
    Write-Host "      $ShortcutPath"
} else {
    Write-Host "[GCC] No autostart shortcut found at:" -ForegroundColor Yellow
    Write-Host "      $ShortcutPath"
}
