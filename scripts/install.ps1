# GATE Command Center — One-line PowerShell Installer (Windows)
# Usage:
#   iwr -useb https://raw.githubusercontent.com/UtsavMurudi/GateTrack/main/scripts/install.ps1 | iex
#
# Installs the latest portable GitHub Release to %LOCALAPPDATA%\GATECommandCenter,
# preserves any existing server\data\ and server\.env on updates, and creates
# Desktop + Start Menu shortcuts. No admin rights required.

& {
    $ErrorActionPreference = 'Stop'

    $Repo = 'UtsavMurudi/GateTrack'
    $InstallDir = Join-Path $env:LOCALAPPDATA 'GATECommandCenter'
    $ApiUrl = "https://api.github.com/repos/$Repo/releases/latest"

    Write-Host ''
    Write-Host '  GATE Command Center — Installer' -ForegroundColor Cyan
    Write-Host '  -------------------------------' -ForegroundColor DarkGray

    # 1. Verify Node.js 20+
    $nodeCmd = Get-Command node -ErrorAction SilentlyContinue
    if (-not $nodeCmd) {
        Write-Host ''
        Write-Host '  [!] Node.js 20+ is required but was not found on PATH.' -ForegroundColor Yellow
        Write-Host '      Install it with:  winget install OpenJS.NodeJS.LTS' -ForegroundColor Gray
        Write-Host '      Or download from: https://nodejs.org/' -ForegroundColor Gray
        Write-Host '      Then restart PowerShell and re-run this command.' -ForegroundColor Gray
        return
    }
    $nodeVersionRaw = (& node -v).Trim() -replace '^v', ''
    $nodeMajor = [int]($nodeVersionRaw.Split('.')[0])
    if ($nodeMajor -lt 20) {
        Write-Host "  [!] Node.js $nodeVersionRaw found, but 20+ is required. Please upgrade Node.js." -ForegroundColor Yellow
        return
    }
    Write-Host "  [ok] Node.js v$nodeVersionRaw" -ForegroundColor Green

    # 2. Abort cleanly if a local server instance is currently running on port 3001
    try {
        $health = Invoke-RestMethod -Uri 'http://127.0.0.1:3001/api/health' -TimeoutSec 2 -ErrorAction Stop
        if ($health -and $health.service -eq 'gate-command-center') {
            Write-Host ''
            Write-Host '  [!] GATE Command Center is currently running on http://127.0.0.1:3001.' -ForegroundColor Yellow
            Write-Host '      Stop the running server before updating so locked files cannot leave a partial install.' -ForegroundColor Gray
            Write-Host '      Then re-run this installer command.' -ForegroundColor Gray
            return
        }
    } catch {
        # Server is not running; safe to proceed.
    }

    # 3. Fetch latest GitHub Release metadata
    Write-Host '  [..] Checking latest GitHub Release...' -ForegroundColor Gray
    $headers = @{ 'User-Agent' = 'gate-command-center-installer' }
    $release = Invoke-RestMethod -Uri $ApiUrl -Headers $headers -UseBasicParsing
    $asset = $release.assets | Where-Object { $_.name -like '*-win-portable.zip' } | Select-Object -First 1
    if (-not $asset) {
        throw "No portable Windows zip asset found in release $($release.tag_name)."
    }
    Write-Host "  [ok] Found $($release.tag_name) ($($asset.name))" -ForegroundColor Green

    # 3. Download and extract to a temp staging folder
    $tempRoot = Join-Path $env:TEMP ("gcc-install-" + [Guid]::NewGuid().ToString('N').Substring(0, 8))
    $zipPath = Join-Path $tempRoot $asset.name
    $stageDir = Join-Path $tempRoot 'stage'
    New-Item -ItemType Directory -Path $stageDir -Force | Out-Null

    try {
        Write-Host '  [..] Downloading release archive...' -ForegroundColor Gray
        Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $zipPath -Headers $headers -UseBasicParsing

        # Verify SHA-256 digest before extracting (fails closed if missing or mismatched)
        $expectedDigest = if ($asset.digest) { ([string]$asset.digest).Trim().ToLowerInvariant() } else { '' }
        if ($expectedDigest -notmatch '^sha256:[0-9a-f]{64}$') {
            throw "Release asset $($asset.name) is missing a valid sha256 digest (got '$expectedDigest'). Refusing to install unverified archive."
        }
        $actualDigest = "sha256:$((Get-FileHash -Path $zipPath -Algorithm SHA256).Hash.ToLowerInvariant())"
        if ($actualDigest -ne $expectedDigest) {
            throw "Downloaded archive failed SHA-256 verification (expected $expectedDigest, got $actualDigest)."
        }
        Write-Host '  [ok] Verified SHA-256 checksum' -ForegroundColor Green

        Write-Host '  [..] Extracting files...' -ForegroundColor Gray
        Expand-Archive -Path $zipPath -DestinationPath $stageDir -Force

        # 4. Copy into InstallDir while preserving existing user data & .env
        New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null
        $preserveData = Join-Path $InstallDir 'server\data'
        $preserveEnv = Join-Path $InstallDir 'server\.env'
        $hasData = Test-Path -LiteralPath $preserveData
        $hasEnv = Test-Path -LiteralPath $preserveEnv

        # Replace app folders cleanly (never touch server\data or server\.env)
        foreach ($folder in @('dist', 'dist-server', 'node_modules', 'scripts', 'server\fixtures')) {
            $src = Join-Path $stageDir $folder
            $dst = Join-Path $InstallDir $folder
            if (Test-Path -LiteralPath $src) {
                if (Test-Path -LiteralPath $dst) {
                    Remove-Item -LiteralPath $dst -Recurse -Force
                }
                $parent = Split-Path -Parent $dst
                if (-not (Test-Path -LiteralPath $parent)) {
                    New-Item -ItemType Directory -Path $parent -Force | Out-Null
                }
                Copy-Item -LiteralPath $src -Destination $dst -Recurse -Force
            }
        }
        foreach ($file in @('package.json', 'package-lock.json', 'start.bat', 'README.md', 'LICENSE')) {
            $src = Join-Path $stageDir $file
            if (Test-Path -LiteralPath $src) {
                Copy-Item -LiteralPath $src -Destination (Join-Path $InstallDir $file) -Force
            }
        }

        if ($hasData -or $hasEnv) {
            Write-Host '  [ok] Preserved existing user data (server\data & .env)' -ForegroundColor Green
        }
    } finally {
        if (Test-Path -LiteralPath $tempRoot) {
            Remove-Item -LiteralPath $tempRoot -Recurse -Force -ErrorAction SilentlyContinue
        }
    }

    # 5. Create Start Menu & Desktop shortcuts
    $startMenuDir = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'
    $desktopDir = [Environment]::GetFolderPath('Desktop')
    $targetBat = Join-Path $InstallDir 'start.bat'
    $wsh = New-Object -ComObject WScript.Shell
    foreach ($dir in @($startMenuDir, $desktopDir)) {
        if ($dir -and (Test-Path -LiteralPath $dir)) {
            $lnk = $wsh.CreateShortcut((Join-Path $dir 'GATE Command Center.lnk'))
            $lnk.TargetPath = $targetBat
            $lnk.WorkingDirectory = $InstallDir
            $lnk.Description = 'Launch GATE Command Center (http://127.0.0.1:3001)'
            $lnk.Save()
        }
    }

    Write-Host ''
    Write-Host "  [done] Installed $($release.tag_name) to:" -ForegroundColor Green
    Write-Host "         $InstallDir" -ForegroundColor White
    Write-Host ''
    Write-Host '  Start it from your Desktop / Start Menu shortcut ("GATE Command Center"),' -ForegroundColor Gray
    Write-Host '  then open http://127.0.0.1:3001' -ForegroundColor Cyan
    Write-Host ''
    Write-Host '  Re-run this same command anytime to update (your data stays intact).' -ForegroundColor DarkGray
    Write-Host "  For silent background startup on login, run: $InstallDir\scripts\install-autostart.ps1" -ForegroundColor DarkGray
    Write-Host ''
}
