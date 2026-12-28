# Safely syncs the local repository with origin/main, rebuilds stale bundles,
# and restarts the detached GATE Command Center server on http://127.0.0.1:3001.
# Never touches server/data/db.json, server/.env, or uncommitted edits.
#
# Usage:
#   npm run sync:local
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts/sync-local.ps1 -Auto

[CmdletBinding()]
param(
    [switch]$Auto,
    [switch]$NoRestart,
    [switch]$ForceBuild
)

$ErrorActionPreference = 'Continue'

$RepoRoot = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $RepoRoot

$DataDir = Join-Path $RepoRoot 'server\data'
if (-not (Test-Path -LiteralPath $DataDir)) {
    New-Item -ItemType Directory -Path $DataDir -Force | Out-Null
}

$LogPath = Join-Path $DataDir 'sync-local.log'
$MaxLogBytes = 2MB
$HealthUrl = 'http://127.0.0.1:3001/api/health'
$BuildShaPath = Join-Path $RepoRoot 'dist-server\.build-sha'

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

function Write-SyncLog {
    param(
        [string]$Message,
        [string]$Level = 'INFO'
    )
    Rotate-LogIfLarge -Path $LogPath
    $ts = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss')
    $modeTag = if ($Auto) { '[auto] ' } else { '' }
    $line = "[$ts] [$Level] $modeTag$Message"
    Add-Content -LiteralPath $LogPath -Value $line -Encoding UTF8
    if (-not $Auto) {
        $color = switch ($Level) {
            'WARN'  { 'Yellow' }
            'ERROR' { 'Red' }
            'OK'    { 'Green' }
            default { 'Cyan' }
        }
        Write-Host $line -ForegroundColor $color
    }
}

function Resolve-NodeTools {
    $nodeCmd = Get-Command node -ErrorAction SilentlyContinue
    if ($nodeCmd -and (Test-Path -LiteralPath $nodeCmd.Source)) {
        $nodeDir = Split-Path -Parent $nodeCmd.Source
        return $nodeDir
    }
    $scoopDir = Join-Path $env:USERPROFILE 'scoop\apps\nodejs\current'
    if (Test-Path -LiteralPath (Join-Path $scoopDir 'node.exe')) {
        if ($env:PATH -notlike "*$scoopDir*") {
            $env:PATH = "$scoopDir;$env:PATH"
        }
        return $scoopDir
    }
    return $null
}

function Get-Health {
    try {
        return Invoke-RestMethod -Uri $HealthUrl -TimeoutSec 3 -ErrorAction Stop
    } catch {
        return $null
    }
}

function Stop-RepoServer {
    $health = Get-Health
    if (-not ($health -and $health.service -eq 'gate-command-center')) {
        return
    }
    $pidsToStop = New-Object System.Collections.Generic.HashSet[int]
    $conns = Get-NetTCPConnection -LocalPort 3001 -State Listen -ErrorAction SilentlyContinue
    foreach ($c in $conns) {
        if ($c.OwningProcess -gt 0) {
            [void]$pidsToStop.Add([int]$c.OwningProcess)
        }
    }
    if ($pidsToStop.Count -eq 0) {
        $repoPattern = [regex]::Escape($RepoRoot)
        $repoSlashPattern = [regex]::Escape(($RepoRoot -replace '\\', '/'))
        $procs = Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue
        foreach ($p in $procs) {
            $cmd = $p.CommandLine
            if (-not $cmd) { continue }
            $isServer = ($cmd -match 'dist-server[\\/]+index\.js') -or ($cmd -match 'server[\\/]+index\.ts')
            $matchesRepo = ($cmd -match $repoPattern) -or ($cmd -match $repoSlashPattern)
            if ($isServer -and $matchesRepo) {
                [void]$pidsToStop.Add([int]$p.ProcessId)
            }
        }
    }
    foreach ($targetPid in $pidsToStop) {
        $procInfo = Get-CimInstance Win32_Process -Filter "ProcessId = $targetPid" -ErrorAction SilentlyContinue
        if (-not $procInfo -or $procInfo.Name -ne 'node.exe') { continue }
        $cmd = $procInfo.CommandLine
        if ($cmd -and (($cmd -match 'dist-server[\\/]+index\.js') -or ($cmd -match 'server[\\/]+index\.ts'))) {
            Write-SyncLog "Stopping stale server PID=$targetPid"
            Stop-Process -Id $targetPid -Force -ErrorAction SilentlyContinue
        }
    }
    # Wait up to 5s for port 3001 to clear.
    for ($i = 0; $i -lt 10; $i++) {
        if (-not (Get-Health)) { break }
        Start-Sleep -Milliseconds 500
    }
}

function Start-RepoServer {
    param([string]$ExpectedSha)
    $vbsPath = Join-Path $PSScriptRoot 'launch-hidden.vbs'
    if (-not (Test-Path -LiteralPath $vbsPath)) {
        Write-SyncLog "Missing launcher wrapper: $vbsPath" 'ERROR'
        return $false
    }
    $wscriptExe = Join-Path $env:SystemRoot 'System32\wscript.exe'
    $argsStr = '"' + $vbsPath + '"'
    Start-Process -FilePath $wscriptExe -ArgumentList $argsStr -WorkingDirectory $RepoRoot | Out-Null

    # Wait up to 20s for /api/health to report ExpectedSha.
    for ($i = 0; $i -lt 40; $i++) {
        Start-Sleep -Milliseconds 500
        $h = Get-Health
        if ($h -and $h.ok -eq $true -and $h.gitSha -eq $ExpectedSha) {
            Write-SyncLog "Live server healthy at $HealthUrl (gitSha=$ExpectedSha)." 'OK'
            return $true
        }
    }
    $finalHealth = Get-Health
    $gotSha = if ($finalHealth) { $finalHealth.gitSha } else { 'unreachable' }
    Write-SyncLog "Server restart check timed out (expected gitSha=$ExpectedSha, got=$gotSha). Check server\data\server.err.log." 'ERROR'
    return $false
}

# Prevent overlapping scheduled/manual sync runs.
$createdNew = $false
$mutex = New-Object System.Threading.Mutex($true, 'Local\GateTrackSyncLocal', [ref]$createdNew)
if (-not $createdNew) {
    exit 0
}

try {
    $nodeDir = Resolve-NodeTools
    if (-not $nodeDir) {
        Write-SyncLog 'node.exe not found on PATH or in Scoop nodejs folder.' 'ERROR'
        exit 1
    }

    if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
        Write-SyncLog 'git not found on PATH.' 'ERROR'
        exit 1
    }

    # 1. Refuse to touch a dirty working tree.
    $status = (git status --porcelain 2>$null)
    if ($LASTEXITCODE -ne 0) {
        Write-SyncLog 'git status failed.' 'ERROR'
        exit 1
    }
    if ($status) {
        $dirtyLines = @($status)
        $preview = ($dirtyLines | Select-Object -First 5) -join ', '
        if ($dirtyLines.Count -gt 5) {
            $preview = "$preview, (+$($dirtyLines.Count - 5) more)"
        }
        if ($Auto) {
            Write-SyncLog "Skipping auto-sync: working tree has uncommitted changes ($preview)." 'WARN'
            exit 0
        }
        Write-SyncLog "Aborting sync: working tree has uncommitted changes ($preview). Commit or stash first." 'WARN'
        exit 1
    }

    # 2. In -Auto mode, never pull or switch off a feature branch.
    $currentBranch = ((git branch --show-current 2>$null) | Out-String).Trim()
    if ($Auto -and $currentBranch -ne 'main') {
        Write-SyncLog "Skipping auto-sync: current branch is '$currentBranch' (expected 'main')."
        exit 0
    }

    # 3. Fetch origin (tolerate offline in -Auto mode).
    git fetch origin --prune 2>&1 | Out-Null
    $fetchOk = ($LASTEXITCODE -eq 0)
    if (-not $fetchOk) {
        if ($Auto) {
            Write-SyncLog 'git fetch origin failed (offline?); checking local build only.' 'WARN'
        } else {
            Write-SyncLog 'git fetch origin failed. Check network connection or GitHub auth.' 'ERROR'
            exit 1
        }
    }

    $pulledNewCommits = $false
    $changedFiles = @()
    $prevHead = ((git rev-parse HEAD 2>$null) | Out-String).Trim()

    if ($fetchOk) {
        # Switch to main in manual mode if currently on another clean branch.
        if ($currentBranch -ne 'main') {
            Write-SyncLog "Switching from '$currentBranch' to 'main'..."
            git checkout main 2>&1 | Out-Null
            if ($LASTEXITCODE -ne 0) {
                Write-SyncLog 'Failed to checkout main.' 'ERROR'
                exit 1
            }
            $currentBranch = 'main'
            $prevHead = ((git rev-parse HEAD 2>$null) | Out-String).Trim()
        }

        $remoteHead = ((git rev-parse origin/main 2>$null) | Out-String).Trim()
        if ($remoteHead -and $prevHead -ne $remoteHead) {
            Write-SyncLog "Fast-forwarding main from $($prevHead.Substring(0,7)) to $($remoteHead.Substring(0,7))..."
            git merge --ff-only origin/main 2>&1 | Out-Null
            if ($LASTEXITCODE -ne 0) {
                Write-SyncLog 'Cannot fast-forward main (local branch diverged). Aborting safely without reset.' 'ERROR'
                exit 1
            }
            $pulledNewCommits = $true
            $changedFiles = @(git diff --name-only $prevHead $remoteHead 2>$null)
            Write-SyncLog "Updated main to $($remoteHead.Substring(0,7)) ($($changedFiles.Count) files changed)." 'OK'
        }
    }

    $headFull = ((git rev-parse HEAD 2>$null) | Out-String).Trim()
    $headShort = ((git rev-parse --short HEAD 2>$null) | Out-String).Trim()

    # 4. Install dependencies if node_modules is missing or package-lock.json changed.
    $lockChanged = $changedFiles -contains 'package-lock.json'
    $needsInstall = (-not (Test-Path -LiteralPath (Join-Path $RepoRoot 'node_modules'))) -or $lockChanged
    if ($needsInstall) {
        Write-SyncLog 'Running npm install...'
        & cmd.exe /c npm install
        if ($LASTEXITCODE -ne 0) {
            Write-SyncLog "npm install failed with exit code $LASTEXITCODE." 'ERROR'
            exit 1
        }
    }

    # 5. Rebuild dist/ and dist-server/ if missing, forced, or stale vs HEAD.
    $clientMissing = -not (Test-Path -LiteralPath (Join-Path $RepoRoot 'dist\index.html'))
    $serverMissing = -not (Test-Path -LiteralPath (Join-Path $RepoRoot 'dist-server\index.js'))
    $recordedSha = if (Test-Path -LiteralPath $BuildShaPath) {
        (Get-Content -LiteralPath $BuildShaPath -Raw -ErrorAction SilentlyContinue).Trim()
    } else {
        ''
    }
    $shaMismatch = ($recordedSha -ne $headShort)
    $needsBuild = $ForceBuild -or $clientMissing -or $serverMissing -or $pulledNewCommits -or $shaMismatch

    $rebuilt = $false
    if ($needsBuild) {
        Write-SyncLog "Building client and server bundles for $headShort..."
        & cmd.exe /c npm run build
        if ($LASTEXITCODE -ne 0) {
            Write-SyncLog "npm run build failed with exit code $LASTEXITCODE. Leaving existing server running." 'ERROR'
            exit 1
        }
        Set-Content -LiteralPath $BuildShaPath -Value $headShort -Encoding ASCII -NoNewline
        $rebuilt = $true
        Write-SyncLog "Build succeeded for $headShort." 'OK'
    }

    # 6. Restart detached server if down, stale, or just rebuilt.
    if ($NoRestart) {
        Write-SyncLog "Sync complete at $headShort (-NoRestart)." 'OK'
        exit 0
    }

    $health = Get-Health
    $serverMatches = ($health -and $health.ok -eq $true -and $health.gitSha -eq $headShort)
    if ($rebuilt -or (-not $serverMatches)) {
        if ($health) {
            Write-SyncLog "Server gitSha=$($health.gitSha) != HEAD=$headShort (rebuilt=$rebuilt); restarting..."
            Stop-RepoServer
        } else {
            Write-SyncLog "Server not running on :3001; launching for $headShort..."
        }
        $ok = Start-RepoServer -ExpectedSha $headShort
        if (-not $ok) {
            exit 1
        }
    } elseif (-not $Auto) {
        Write-SyncLog "Already up to date at $headShort and live server matches HEAD." 'OK'
    }

    exit 0
} finally {
    if ($mutex) {
        try { $mutex.ReleaseMutex() | Out-Null } catch {}
        $mutex.Dispose()
    }
}
