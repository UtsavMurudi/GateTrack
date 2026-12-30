#!/usr/bin/env bash
set -euo pipefail

# GateTrack (GATE Command Center) — Installer for macOS & Linux
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/UtsavMurudi/GateTrack/main/scripts/install.sh | bash
#
# Clones or updates GateTrack in ~/.local/share/gatetrack while preserving
# existing server/data/ and server/.env, builds production bundles, and prints
# the start command. Requires Node.js 20+ and Git.

REPO_URL="https://github.com/UtsavMurudi/GateTrack.git"
INSTALL_DIR="${GATETRACK_INSTALL_DIR:-$HOME/.local/share/gatetrack}"

echo ""
echo "  GateTrack — GATE Command Center Installer"
echo "  -----------------------------------------"

if ! command -v node >/dev/null 2>&1; then
  echo "  [!] Node.js 20+ is required but was not found on PATH."
  echo "      Install from https://nodejs.org/ and re-run this command."
  exit 1
fi

NODE_VER="$(node -v | sed 's/^v//')"
NODE_MAJOR="${NODE_VER%%.*}"
if [ "$NODE_MAJOR" -lt 20 ]; then
  echo "  [!] Node.js $NODE_VER found, but 20+ is required."
  exit 1
fi
echo "  [ok] Node.js v$NODE_VER"

if ! command -v git >/dev/null 2>&1; then
  echo "  [!] Git is required but was not found on PATH."
  exit 1
fi

mkdir -p "$(dirname "$INSTALL_DIR")"

if [ -d "$INSTALL_DIR/.git" ]; then
  echo "  [..] Updating existing install in $INSTALL_DIR..."
  git -C "$INSTALL_DIR" fetch origin main
  git -C "$INSTALL_DIR" merge --ff-only origin/main
else
  echo "  [..] Cloning repository into $INSTALL_DIR..."
  git clone --depth 1 "$REPO_URL" "$INSTALL_DIR"
fi

echo "  [..] Installing dependencies and building..."
(
  cd "$INSTALL_DIR"
  npm ci
  npm run build
)

echo ""
echo "  [done] GateTrack is ready in: $INSTALL_DIR"
echo "         Existing server/data/ and server/.env are preserved on updates."
echo ""
echo "  Start the server:"
echo "    cd \"$INSTALL_DIR\" && npm start"
echo "  Then open: http://127.0.0.1:3001"
echo ""
