# Installs a user-level Windows Startup shortcut that launches the GATE Command Center
# server silently (zero console flash) on http://127.0.0.1:3001 after every Windows login.
# Zero administrator privileges required.

[CmdletBinding()]
param(
    [switch]$StartNow
)

$ErrorActionPreference = 'Stop'

$RepoRoot = Split-Path -Parent $PSScriptRoot
$StartupDir = [Environment]::GetFolderPath('Startup')
$ShortcutPath = Join-Path $StartupDir 'GATE Command Center.lnk'
$VbsPath = Join-Path $PSScriptRoot 'launch-hidden.vbs'
$PsScriptPath = Join-Path $PSScriptRoot 'run-server-hidden.ps1'

if (-not (Test-Path -LiteralPath $VbsPath)) {
    throw "Missing launcher wrapper: $VbsPath"
}
if (-not (Test-Path -LiteralPath $PsScriptPath)) {
    throw "Missing hidden server script: $PsScriptPath"
}

$NodeCmd = Get-Command node -ErrorAction SilentlyContinue
if (-not $NodeCmd -and -not (Test-Path -LiteralPath (Join-Path $env:USERPROFILE 'scoop\apps\nodejs\current\node.exe'))) {
    throw 'Node.js was not found on PATH. Please install Node.js 20+ before installing autostart.'
}

$WScriptExe = Join-Path $env:SystemRoot 'System32\wscript.exe'
$ShortcutArgs = '"' + $VbsPath + '"'

# Guard against Windows IShellLink's silent 1023-char Arguments truncation limit.
if ($ShortcutArgs.Length -ge 1000) {
    throw "Shortcut Arguments too long ($($ShortcutArgs.Length) chars)."
}

$WshShell = New-Object -ComObject WScript.Shell
$Shortcut = $WshShell.CreateShortcut($ShortcutPath)
$Shortcut.TargetPath = $WScriptExe
$Shortcut.Arguments = $ShortcutArgs
$Shortcut.WorkingDirectory = $RepoRoot
$Shortcut.WindowStyle = 1
$Shortcut.Description = 'GATE Command Center local server (http://127.0.0.1:3001)'
$Shortcut.Save()

Write-Host "[GCC] Autostart shortcut created:" -ForegroundColor Green
Write-Host "      $ShortcutPath"
Write-Host "[GCC] Target: $WScriptExe $ShortcutArgs"
Write-Host "[GCC] Args length: $($ShortcutArgs.Length) chars"
Write-Host "[GCC] Target repo: $RepoRoot"
Write-Host "[GCC] URL: http://127.0.0.1:3001"

if (-not (Test-Path -LiteralPath (Join-Path $RepoRoot 'dist\index.html'))) {
    Write-Host "[GCC] Tip: Run 'npm run build' once so the first startup is instant." -ForegroundColor Yellow
}

if ($StartNow) {
    Write-Host "[GCC] Starting server in background now..." -ForegroundColor Cyan
    Start-Process -FilePath $WScriptExe -ArgumentList $ShortcutArgs -WorkingDirectory $RepoRoot
    Start-Sleep -Seconds 3
    try {
        $health = Invoke-RestMethod -Uri 'http://127.0.0.1:3001/api/health' -TimeoutSec 3 -ErrorAction Stop
        if ($health.ok -eq $true) {
            Write-Host "[GCC] Server is live at http://127.0.0.1:3001" -ForegroundColor Green
        }
    } catch {
        Write-Host "[GCC] Launcher started. Check server\data\autostart.log if not up yet." -ForegroundColor Yellow
    }
}
