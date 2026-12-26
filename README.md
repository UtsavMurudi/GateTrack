# GATE Command Center

[![CI](https://github.com/UtsavMurudi/GateTrack/actions/workflows/ci.yml/badge.svg)](https://github.com/UtsavMurudi/GateTrack/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Release](https://img.shields.io/github/v/release/UtsavMurudi/GateTrack)](https://github.com/UtsavMurudi/GateTrack/releases)

A **local-first GATE 2028 preparation hub** built with React 19, Express, and TypeScript — featuring a dark-first GateGrind workbench UI (with light & auto modes), adaptive timetable with EWMA pacing & planned tests, **Study Reports** (24-hour polar Study Clock, 52-week hourly ridgeline, period comparisons, built-in stopwatch), **Highlights** (**GATE Wrapped**, **Stats Poster**, **On This Day**), FSRS-6 spaced repetition with live interval previews, earned-foil activity heatmap, F/C/S/T mistake notebook & mock post-mortems, authenticated GATE Grind sync, `fsync` GFS backups, and TickTick Stopwatch-only effort telemetry.

> All study progress, backups, and tokens live **exclusively on your computer** (`server/data/db.json` and `server/.env`). Zero cloud accounts, zero telemetry.

![Dashboard — Demo Workspace](docs/screenshots/dashboard.png)

*All screenshots below are captured from the isolated Demo Workspace (zero personal data).*

---

## Table of Contents

- [Features](#features)
  - [Dashboard, Full-Day Timeline & Activity Heatmap](#dashboard-full-day-timeline--activity-heatmap)
  - [Study Reports & Stopwatch Telemetry](#study-reports--stopwatch-telemetry)
  - [Highlights Suite](#highlights-suite)
  - [Adaptive Timetable & Goal Planner](#adaptive-timetable--goal-planner)
  - [Curriculum & DPPs Manager](#curriculum--dpps-manager)
  - [FSRS-6 Spaced Repetition Queue](#fsrs-6-spaced-repetition-queue)
  - [PYQ Grind, Error Notebook & Analysis Workbench](#pyq-grind-error-notebook--analysis-workbench)
  - [Onboarding, Effort Telemetry & Local Durability](#onboarding-effort-telemetry--local-durability)
- [Quick Start](#quick-start)
  - [Option 1: One-Line PowerShell Install](#option-1-one-line-powershell-install-windows-recommended)
  - [Option 2: Download a Portable Release](#option-2-download-a-portable-release-windows)
  - [Option 3: Run from Source](#option-3-run-from-source)
- [Browser Companion (GATE Grind Sync)](#browser-companion-gate-grind-sync)
- [Privacy & Local Data](#privacy--local-data)
- [Development](#development)
- [Contributing & Security](#contributing--security)
- [License](#license)

---

## Features

### Dashboard, Full-Day Timeline & Activity Heatmap

Compact single-row hero banner paired with a shared 12:00 AM–12:00 AM **Full-Day Timeline**, an icon-only top-bar theme dropdown, standardized KPI rings, a full-year GitHub-style contribution graph with earned-foil overachievement tiers (`Base`, `+1` to `+5+`), missed-block penalty tiles, built-in stopwatch minutes in tooltips & **Done Today**, plus **Done Today & Next Wins**.

![Activity Heatmap & Done Today](docs/screenshots/dashboard-heatmap.png)

### Study Reports & Stopwatch Telemetry

Last.fm-style analytics view (`#reports`) featuring 5 **Quick Facts** tiles (including selected day vs same weekday last week), Weekly/Monthly grouped period comparison bar charts, a 24-hour polar **Study Clock** with chronotype classification, a **Playback · 52-Week Hourly Ridgeline** plot, and built-in GateTrack stopwatch session logging with offline `localStorage` queueing.

| Quick Facts & Weekly Study Time | 24-Hour Polar Study Clock |
| :---: | :---: |
| ![Study Reports Overview](docs/screenshots/reports-overview.png) | ![24-Hour Polar Study Clock](docs/screenshots/reports-study-clock.png) |

![Playback · 52-Week Hourly Ridgeline](docs/screenshots/reports-ridgeline.png)

### Highlights Suite

- **GATE Wrapped:** 5-slide keyboard-navigable recap deck (`Month` / `Quarter` / `Year`) with brushed-metal share slide and PNG export.
- **Stats Poster:** Letterboxd-style `Month` / `Year` / `All-Time` poster with totals strip, milestone favorites, subject mastery bars, weekday histogram, and print styling.

| GATE Wrapped | Stats Poster |
| :---: | :---: |
| ![GATE Wrapped](docs/screenshots/gate-wrapped.png) | ![Stats Poster](docs/screenshots/stats-poster.png) |

- **On This Day & Recall Roulette:** 30/90/180/365-day prep echoes paired with current progress and a weighted 60s recall prompt.

![On This Day & 60s Recall Roulette](docs/screenshots/on-this-day.png)

### Adaptive Timetable & Goal Planner

Interleaves multiple active subjects while preserving intra-subject order and gating DPPs on completed chapter lectures. Includes planned **tests** as a first-class option alongside Lectures and DPPs (`type: 'test'`, `includeTests` in Goal Planner, manual pinning & auto-scheduling), atomic block defer, closed-day rollover preservation, prerequisite sequencer, per-subject deadlines, EWMA pace calibration (`alpha = 0.35`), persistent close-day feedback, undo day closure, post-close item additions, and a persistent top-bar stopwatch capsule with resume and dismiss.

![Adaptive Timetable](docs/screenshots/timetable.png)

### Curriculum & DPPs Manager

Full CRUD for subjects, chapters, virtualized lecture lists (with planned vs. actual duration sync from the Timetable stopwatch), DPPs, planned tests (with default durations 180m/90m/60m), target hours, and Batch/Khazana source labels.

![Curriculum & DPPs](docs/screenshots/curriculum.png)

### FSRS-6 Spaced Repetition Queue

Adaptive DSR scheduler with configurable desired retention (`85%–94%`, default `90%`), live next-interval previews (`Low` / `Med` / `High`), accessible `InfoTip` tooltips, lapse-repair workflows, editable completed/last-revised/review/history dates, inline completion sync between Timetable and Revision Queue, interleaved drills, and CSV / TSV (Sheets) export.

![FSRS-6 Revision Queue with Live Previews](docs/screenshots/revision.png)

### PYQ Grind, Error Notebook & Analysis Workbench

Quick `+1` / `+5` / `+10` logging, saved lists, mock attempts, 3-pass PYQ tracking, an **F/C/S/T** mistake notebook (`Formula`, `Concept`, `Silly`, `Time-Trap`, plus `Pre-Mock S+T` filter), mock post-mortems, confidence-vs-accuracy calibration, printable **Final War Sheet**, and GATE Grind sync via the companion browser extension, userscript, or bookmarklet.

| PYQ Grind Tracker | Error Notebook & Post-Mortems |
| :---: | :---: |
| ![PYQ Grind Tracker](docs/screenshots/pyq.png) | ![Error Notebook & Post-Mortem Workbench](docs/screenshots/analysis-workbench.png) |

### Onboarding, Effort Telemetry & Local Durability

- **First-Time Onboarding & Guided Walkthroughs:** Setup wizard with selective syllabus template seeding, smart setup checklist, and sequential interactive tours across all primary views.
- **TickTick Effort Telemetry & Alias Triage:** Stopwatch-only (`type=1`) session syncing with automatic subject mapping, editable alias rules, and unassigned effort totals.
- **Local Durability, Diagnostics & Sync Safety:** `fsync` Grandfather-Father-Son (7d / 4w / 12m) backup rotation, one-click backup integrity verification, diagnostics panel (including collapsible log tails and running build version, stamped git SHA, and build time), GateGrind sync canary with drift warnings, and sync audit history.
- **Sanitized Subject Catalog Included:** Ships with a clean 11-subject GATE CS/IT syllabus template (`server/fixtures/subjectsTemplate.json` — 82 chapters, 464 lectures, durations, 90 DPPs, 63 planned tests) containing **zero personal progress, completion flags, notes, or logs**.

---

## Quick Start

### Option 1: One-Line PowerShell Install *(Windows, recommended)*

Paste this into PowerShell — no admin rights or Git required (just **Node.js 20+**):

```powershell
iwr -useb https://raw.githubusercontent.com/UtsavMurudi/GateTrack/main/scripts/install.ps1 | iex
```

This downloads the latest release to `%LOCALAPPDATA%\GATECommandCenter`, creates **Desktop** and **Start Menu** shortcuts (`GATE Command Center`), and **preserves your existing `server\data\` and `.env`** whenever you re-run it to update.

On first launch, a clean empty `server/data/db.json` is created automatically. Click **Load Demo Workspace** inside the app to explore, or add your own subjects.

### Option 2: Download a Portable Release (Windows)

1. Download the latest `GateTrack-v*-win-portable.zip` from the **[Releases](https://github.com/UtsavMurudi/GateTrack/releases)** page.
2. Unzip it anywhere and make sure **Node.js 20+** is installed.
3. Double-click **`start.bat`** and open **`http://127.0.0.1:3001`**.

### Option 3: Run from Source

```bash
git clone https://github.com/UtsavMurudi/GateTrack.git
cd GateTrack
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
npm run verify:ui        # Isolated API + headless CDP smoke check (temp db.json)
npm run check:server     # Confirm detached :3001 matches current HEAD
npm run sync:local       # Fast-forward main, rebuild, and restart detached server
```

---

## Contributing & Security

- Report bugs or suggest features using the **[Issue templates](https://github.com/UtsavMurudi/GateTrack/issues/new/choose)**.
- See **[CONTRIBUTING.md](CONTRIBUTING.md)** for branch/PR workflow and **[CODING_STANDARDS.md](CODING_STANDARDS.md)** for review rules.
- Report security issues privately via **[SECURITY.md](SECURITY.md)**.
- Release history lives in **[CHANGELOG.md](CHANGELOG.md)**.

## License

[MIT](LICENSE) © 2026 Utsav Murudi
