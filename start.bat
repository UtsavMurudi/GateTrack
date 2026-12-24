@echo off
setlocal
cd /d "%~dp0"

title GATE Command Center (127.0.0.1:3001)

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js was not found on PATH. Install Node.js 20+ and try again.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo [GCC] Installing dependencies...
  call npm install
  if errorlevel 1 (
    echo [ERROR] npm install failed.
    pause
    exit /b 1
  )
)

if not exist "dist\index.html" (
  echo [GCC] Building frontend bundle ^(dist/^)...
  call npm run build:client
  if errorlevel 1 (
    echo [ERROR] Frontend build failed.
    pause
    exit /b 1
  )
)

set "HOST=127.0.0.1"
set "PORT=3001"
set "NODE_ENV=production"

echo [GCC] Starting GATE Command Center at http://127.0.0.1:3001
echo [GCC] Keep this window open, or run scripts\install-autostart.ps1 for hidden startup.
echo.

if exist "dist-server\index.js" (
  node dist-server/index.js
) else (
  node --import tsx server/index.ts
)
if errorlevel 1 (
  echo.
  echo [ERROR] Server exited with code %errorlevel%.
  pause
)
