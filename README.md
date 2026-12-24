# GATE Command Center

[![CI](https://github.com/UtsavMurudi/gate-command-center/actions/workflows/ci.yml/badge.svg)](https://github.com/UtsavMurudi/gate-command-center/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Release](https://img.shields.io/github/v/release/UtsavMurudi/gate-command-center)](https://github.com/UtsavMurudi/gate-command-center/releases)

A **local-first GATE 2028 preparation hub** built with React 19, Express, and TypeScript — featuring a dark-first GateGrind workbench UI, adaptive timetable with EWMA pacing, spaced repetition, PYQ tracking, authenticated GATE Grind sync, and TickTick Stopwatch-only effort telemetry.

> All study progress, backups, and tokens live **exclusively on your computer** (`server/data/db.json` and `server/.env`). Zero cloud accounts, zero telemetry.

---

## Screenshots *(Demo Workspace)*

![Dashboard — Demo Workspace](docs/screenshots/dashboard.png)

| Adaptive Timetable | Curriculum & DPPs |
| :---: | :---: |
| ![Timetable](docs/screenshots/timetable.png) | ![Curriculum & DPPs](docs/screenshots/curriculum.png) |

---

## Features

- **Adaptive Timetable & Goal Planner:** Interleaves multiple active subjects with chapter-linked DPPs, per-subject deadlines, smooth rollover, and EWMA pace calibration (`alpha = 0.35`).
- **Curriculum & DPPs Manager:** Full CRUD for subjects, chapters, lectures (with planned vs. actual duration sync from the Timetable stopwatch), DPPs, planned tests, target hours, and Batch/Khazana labels.
- **Spaced Repetition Queue:** Auto-enrolls completed chapters across `[3, 7, 14, 30, 60, 120, 180, 240]`-day stages with confidence-based scheduling (`High` / `Medium` / `Low`).
- **PYQ Grind & GATE Grind Sync:** Tracks solved counts, accuracy, checkpoints, saved lists, aptitude readiness, and mock attempts via the companion browser extension, userscript, or bookmarklet.
- **TickTick Effort Telemetry:** Stopwatch-only (`type=1`) session syncing with automatic subject mapping and unassigned effort totals.
- **Sanitized Subject Catalog Included:** Ships with a clean 11-subject GATE CS/IT syllabus template (`server/fixtures/subjectsTemplate.json` — 82 chapters, 464 lectures, durations, 90 DPPs, 63 planned tests) containing **zero personal progress, completion flags, notes, or logs**.

---

## Quick Start

### Option 1: One-Line PowerShell Install *(Windows, recommended)*

Paste this into PowerShell — no admin rights or Git required (just **Node.js 20+**):

```powershell
iwr -useb https://raw.githubusercontent.com/UtsavMurudi/gate-command-center/main/scripts/install.ps1 | iex
```

This downloads the latest release to `%LOCALAPPDATA%\GATECommandCenter`, creates **Desktop** and **Start Menu** shortcuts (`GATE Command Center`), and **preserves your existing `server\data\` and `.env`** whenever you re-run it to update.

On first launch, a clean empty `server/data/db.json` is created automatically. Click **Load Demo Workspace** inside the app to explore, or add your own subjects.

### Option 2: Download a Portable Release (Windows)

1. Download the latest `gate-command-center-v*-win-portable.zip` from the **[Releases](https://github.com/UtsavMurudi/gate-command-center/releases)** page.
2. Unzip it anywhere and make sure **Node.js 20+** is installed.
3. Double-click **`start.bat`** and open **`http://127.0.0.1:3001`**.

### Option 3: Run from Source

```bash
git clone https://github.com/UtsavMurudi/gate-command-center.git
cd gate-command-center
npm install
npm run build
npm start
```

Open **`http://127.0.0.1:3001`** in your browser.

*(Optional)* Seed the sanitized 11-subject GATE CS/IT catalog (chapters, lecture durations, DPPs, planned tests — all incomplete, zero progress):

```bash
npm run seed:subjects
```

For Windows background autostart with zero terminal window, see `scripts/install-autostart.ps1` (runs detached via `scripts/launch-hidden.vbs` → `scripts/run-server-hidden.ps1`).

---

## Browser Companion (GATE Grind Sync)

See [`extension/README.md`](extension/README.md) for setting up:
- **Permanent Userscript** (Violentmonkey / Tampermonkey — survives restarts)
- **Temporary Zen Browser / Firefox Add-on** (`extension/manifest.json`)
- **One-Click Bookmarklet**

Tokens stay inside the site tab's `localStorage` and are never sent to `127.0.0.1:3001`.

---

## Privacy & Local Data

| Path | Contents | Tracked by Git? |
| :--- | :--- | :--- |
| `server/data/db.json` | Your personal progress, completions, timetable, logs | **No** (`.gitignore`) |
| `server/data/backups/` | Automatic JSON backups created on major actions | **No** (`.gitignore`) |
| `server/.env` | Your optional TickTick API token | **No** (`.gitignore`) |
| `server/fixtures/subjectsTemplate.json` | Public syllabus structure only (zero progress) | Yes |

Use **Settings → Export JSON** anytime to back up your personal `db.json` to your own drive.

---

## Development

```bash
npm run dev              # Concurrent Vite UI (:5173) + tsx API (:3001)
npm run check            # typecheck + unit/integration tests + extension drift check
npm run build            # Build client (dist/) + server (dist-server/)
npm run build:extension  # Regenerate extension content script & userscript from core
node scripts/verify-ui.mjs  # Isolated API + headless CDP smoke check (temp db.json)
```

---

## Contributing & Security

- Report bugs or suggest features using the **[Issue templates](https://github.com/UtsavMurudi/gate-command-center/issues/new/choose)**.
- See **[CONTRIBUTING.md](CONTRIBUTING.md)** for branch/PR workflow and **[CODING_STANDARDS.md](CODING_STANDARDS.md)** for review rules.
- Report security issues privately via **[SECURITY.md](SECURITY.md)**.
- Release history lives in **[CHANGELOG.md](CHANGELOG.md)**.

## License

[MIT](LICENSE) © 2026 Utsav Murudi
