# Hidden background launcher & lightweight crash supervisor for GATE Command Center.
# Invoked silently by scripts\launch-hidden.vbs from the Windows Startup folder.

[CmdletBinding()]
param()

$ErrorActionPreference = 'Continue'

$RepoRoot = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $RepoRoot

$DataDir = Join-Path $RepoRoot 'server\data'
if (-not (Test-Path -LiteralPath $DataDir)) {
    New-Item -ItemType Directory -Path $DataDir -Force | Out-Null
}

$LauncherLog = Join-Path $DataDir 'autostart.log'
$ServerOutLog = Join-Path $DataDir 'server.log'
$ServerErrLog = Join-Path $DataDir 'server.err.log'
$MaxLogBytes = 2MB

function Rotate-LogIfLarge {
    param([string]$Path)
    if (Test-Path -LiteralPath $Path) {
        try {
            $item = Get-Item -LiteralPath $Path -ErrorAction Stop
            if ($item.Length -gt $MaxLogBytes) {
                $old = "$Path.old"
                if (Test-Path -LiteralPath $old) { Remove-Item -LiteralPath $old -Force -ErrorAction SilentlyContinue }
                Move-Item -LiteralPath $Path -Destination $old -Force -ErrorAction SilentlyContinue
            }
        } catch {
            # Ignore rotation errors if file is momentarily locked
        }
    }
}

function Write-LauncherLog {
    param([string]$Message)
    Rotate-LogIfLarge -Path $LauncherLog
    $ts = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss')
    Add-Content -LiteralPath $LauncherLog -Value "[$ts] $Message" -Encoding UTF8
}

function Test-GccHealthy {
    try {
        $resp = Invoke-RestMethod -Uri 'http://127.0.0.1:3001/api/health' -TimeoutSec 2 -ErrorAction Stop
        return ($resp.ok -eq $true -and $resp.service -eq 'gate-command-center')
    } catch {
        return $false
    }
}

# Prevent duplicate concurrent launcher processes.
$createdNew = $false
$mutex = New-Object System.Threading.Mutex($true, 'Local\GATECommandCenterAutostart', [ref]$createdNew)
if (-not $createdNew) {
    exit 0
}

try {
    if (Test-GccHealthy) {
        Write-LauncherLog 'Already healthy on http://127.0.0.1:3001 - skipping launch.'
        exit 0
    }

    $env:HOST = '127.0.0.1'
    $env:PORT = '3001'
    $env:NODE_ENV = 'production'

    # Resolve Node.js dynamically with Scoop fallback.
    $NodePath = $null
    $NodeCmd = Get-Command node -ErrorAction SilentlyContinue
    if ($NodeCmd -and (Test-Path -LiteralPath $NodeCmd.Source)) {
        $NodePath = $NodeCmd.Source
    } elseif (Test-Path -LiteralPath (Join-Path $env:USERPROFILE 'scoop\apps\nodejs\current\node.exe')) {
        $NodePath = Join-Path $env:USERPROFILE 'scoop\apps\nodejs\current\node.exe'
    }
    if (-not $NodePath) {
        Write-LauncherLog 'ERROR: node.exe not found on PATH or in Scoop nodejs folder.'
        exit 1
    }

    # Ensure production bundles exist and match current HEAD.
    $DistServerEntry = Join-Path $RepoRoot 'dist-server\index.js'
    $BuildShaPath = Join-Path $RepoRoot 'dist-server\.build-sha'
    $HeadShort = $null
    if (Get-Command git -ErrorAction SilentlyContinue) {
        $HeadShort = ((git rev-parse --short HEAD 2>$null) | Out-String).Trim()
    }
    $RecordedSha = if (Test-Path -LiteralPath $BuildShaPath) {
        (Get-Content -LiteralPath $BuildShaPath -Raw -ErrorAction SilentlyContinue).Trim()
    } else {
        ''
    }
    $BundlesStale = [bool]($HeadShort -and ($RecordedSha -ne $HeadShort))

    if ((-not (Test-Path -LiteralPath (Join-Path $RepoRoot 'dist\index.html'))) -or $BundlesStale) {
        Write-LauncherLog "Rebuilding frontend bundle (stale=$BundlesStale, head=$HeadShort, recorded=$RecordedSha)..."
        $p = Start-Process -FilePath 'cmd.exe' -ArgumentList '/c npm run build:client' -WorkingDirectory $RepoRoot -WindowStyle Hidden -Wait -PassThru
        if ($p.ExitCode -ne 0) {
            Write-LauncherLog "ERROR: Frontend build failed with exit code $($p.ExitCode)."
            exit 1
        }
    }

    if ((-not (Test-Path -LiteralPath $DistServerEntry)) -or $BundlesStale) {
        Write-LauncherLog "Rebuilding server bundle (stale=$BundlesStale, head=$HeadShort, recorded=$RecordedSha)..."
        $p = Start-Process -FilePath 'cmd.exe' -ArgumentList '/c npm run build:server' -WorkingDirectory $RepoRoot -WindowStyle Hidden -Wait -PassThru
        if ($p.ExitCode -ne 0) {
            Write-LauncherLog "WARN: Server build failed (code $($p.ExitCode)); falling back to tsx."
        } elseif ($HeadShort) {
            Set-Content -LiteralPath $BuildShaPath -Value $HeadShort -Encoding ASCII -NoNewline
        }
    }

    $NodeArgs = if (Test-Path -LiteralPath $DistServerEntry) {
        'dist-server/index.js'
    } else {
        '--import tsx server/index.ts'
    }

    $crashTimes = New-Object System.Collections.Generic.List[datetime]
    Write-LauncherLog "Starting supervisor using $NodePath $NodeArgs"

    while ($true) {
        if (Test-GccHealthy) {
            Write-LauncherLog 'Detected healthy instance on http://127.0.0.1:3001 - stopping supervisor.'
            exit 0
        }

        Rotate-LogIfLarge -Path $ServerOutLog
        Rotate-LogIfLarge -Path $ServerErrLog

        $proc = Start-Process `
            -FilePath $NodePath `
            -ArgumentList $NodeArgs `
            -WorkingDirectory $RepoRoot `
            -WindowStyle Hidden `
            -RedirectStandardOutput $ServerOutLog `
            -RedirectStandardError $ServerErrLog `
            -PassThru

        $childPid = $proc.Id
        # Pin the process handle so Windows PowerShell 5.1 preserves ExitCode after WaitForExit().
        $null = $proc.Handle
        Write-LauncherLog "Launched server PID=$childPid ($NodeArgs)."
        $proc.WaitForExit()
        $exitCode = $proc.ExitCode
        if ($null -ne $exitCode -and $exitCode -eq 0) {
            Write-LauncherLog "Server PID=$childPid exited cleanly (code 0)."
            exit 0
        }

        # Do not race with an active self-update worker (checked only on child exit so
        # rollback relaunches via launch-hidden.vbs can still start before lock cleanup).
        $updateLockPath = Join-Path $DataDir 'update.lock'
        if (Test-Path -LiteralPath $updateLockPath) {
            try {
                $lockAge = (Get-Date) - (Get-Item -LiteralPath $updateLockPath -ErrorAction Stop).LastWriteTime
                if ($lockAge.TotalMinutes -lt 10) {
                    Write-LauncherLog "Server PID=$childPid exited while self-update is active (update.lock present); stopping supervisor."
                    exit 0
                }
            } catch {
                # Ignore stat errors on transient lock files
            }
        }

        $exitCodeLabel = if ($null -ne $exitCode) { "$exitCode" } else { 'unknown' }

        # If another instance already bound port 3001 while we started, step aside cleanly.
        if (Test-GccHealthy) {
            Write-LauncherLog "Server PID=$childPid exited (code $exitCodeLabel), but http://127.0.0.1:3001 is already healthy."
            exit 0
        }

        $now = Get-Date
        $crashTimes.Add($now)
        $cutoff = $now.AddSeconds(-60)
        for ($i = $crashTimes.Count - 1; $i -ge 0; $i--) {
            if ($crashTimes[$i] -lt $cutoff) { $crashTimes.RemoveAt($i) }
        }

        $errTail = ''
        if (Test-Path -LiteralPath $ServerErrLog) {
            $lastLine = Get-Content -LiteralPath $ServerErrLog -Tail 1 -ErrorAction SilentlyContinue
            if ($lastLine) { $errTail = " | stderr: $lastLine" }
        }
        Write-LauncherLog "Server PID=$childPid exited unexpectedly with code $exitCodeLabel ($($crashTimes.Count)/5 crashes in 60s)$errTail"
        if ($crashTimes.Count -ge 5) {
            Write-LauncherLog 'Crash limit reached (5 in 60s); stopping supervisor. Check server.err.log.'
            exit 1
        }

        Start-Sleep -Seconds 5
    }
} finally {
    if ($mutex) {
        try { $mutex.ReleaseMutex() | Out-Null } catch {}
        $mutex.Dispose()
    }
}
