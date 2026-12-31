# GateTrack

**GATE Command Center** — Free, open-source GATE study planner for web and desktop.

[![CI](https://github.com/UtsavMurudi/GateTrack/actions/workflows/ci.yml/badge.svg)](https://github.com/UtsavMurudi/GateTrack/actions/workflows/ci.yml)
[![Open Web App](https://img.shields.io/badge/Open_Web_App-gatetrack.pages.dev-21569f)](https://gatetrack.pages.dev/)
[![Discussions](https://img.shields.io/badge/Community-Discussions-3fb950)](https://github.com/UtsavMurudi/GateTrack/discussions)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Release](https://img.shields.io/github/v/release/UtsavMurudi/GateTrack)](https://github.com/UtsavMurudi/GateTrack/releases)

**[Open Web App → `gatetrack.pages.dev`](https://gatetrack.pages.dev/)** · **[Desktop Install](#quick-start)** · **[Join Discussions](https://github.com/UtsavMurudi/GateTrack/discussions)**

A **local-first GATE preparation hub** built with React 19, Express, and TypeScript — featuring a dark-first obsidian workbench UI (with light & auto modes), adaptive timetable with EWMA pacing, planned tests & optional one-way TickTick task sync, **Reports & Effort** (24-hour polar Study Clock, 52-week hourly ridgeline, period comparisons, built-in stopwatch, and TickTick Effort tab), **Highlights** (**GATE Wrapped**, **Stats Poster**, **On This Day**), FSRS-6 spaced repetition with live interval previews, yearly **Study Heatmap** with 6 flat hue-shifted palettes, built-in **GATE Overflow PDF PYQ Bank** (multi-branch syllabus, 3-mode mock test engine, Daily 15 MCQ Challenge), `fsync` GFS backups, and keyboard shortcuts.

> **Try it in 10 seconds with zero install:** Visit **[`gatetrack.pages.dev`](https://gatetrack.pages.dev/)** to explore the full-year **Demo Workspace**, then click **Start My Workspace** to track your own GATE prep privately in your browser (export/import JSON anytime).  
> Want auto-backups, TickTick sync, or official GATE Overflow PDF downloads? Run the optional **local desktop app** — all data stays exclusively on your computer (`server/data/db.json` and `server/.env`). Zero cloud accounts, zero telemetry.

![Dashboard — Demo Workspace](docs/screenshots/dashboard.png)

---

## Quick Start

### Option 1: Use in Browser *(Zero Install — Any OS / Mobile)*

No Node.js, no terminal, no login required:

1. Open **[`gatetrack.pages.dev`](https://gatetrack.pages.dev/)** on Windows, macOS, Linux, Android, or iPad.
2. Explore the lived-in Demo Workspace, then click **`Start My Workspace`** in the top bar.
3. Pick your exam date, daily study hours, and either start blank or load the sanitized 11-subject GATE CS/IT syllabus.
4. Everything stays privately in your browser's local storage — use **`Export JSON` / `Import JSON`** in the top bar anytime (and move seamlessly to the desktop app later).

### Option 2: One-Line PowerShell Install *(Windows, recommended)*

Paste this into PowerShell — no admin rights or Git required (just **Node.js 20+**):

```powershell
iwr -useb https://raw.githubusercontent.com/UtsavMurudi/GateTrack/main/scripts/install.ps1 | iex
```

This downloads the latest release to `%LOCALAPPDATA%\GATECommandCenter`, creates **Desktop** and **Start Menu** shortcuts (`GATE Command Center`), and **preserves your existing `server\data\` and `.env`** whenever you re-run it to update.

On first launch, a clean empty `server/data/db.json` is created automatically. Click **Load Demo Workspace** inside the app to explore, or add your own subjects.

### Option 3: macOS & Linux Install

Requires **Node.js 20+** and **Git**:

```bash
curl -fsSL https://raw.githubusercontent.com/UtsavMurudi/GateTrack/main/scripts/install.sh | bash
```

Installs to `~/.local/share/gatetrack` and preserves `server/data/` and `server/.env` when re-run to update.

### Option 4: Portable Release or Run from Source

**Portable zip (Windows):**

1. Download the latest `GateTrack-v*-win-portable.zip` from the **[Releases](https://github.com/UtsavMurudi/GateTrack/releases)** page.
2. Unzip it anywhere and make sure **Node.js 20+** is installed.
3. Double-click **`start.bat`** and open **`http://127.0.0.1:3001`**.

**Run from source (all platforms):**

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

## Table of Contents

- [Quick Start](#quick-start)
  - [Option 1: Use in Browser (Zero Install)](#option-1-use-in-browser-zero-install--any-os--mobile)
  - [Option 2: One-Line PowerShell Install (Windows)](#option-2-one-line-powershell-install-windows-recommended)
  - [Option 3: macOS & Linux Install](#option-3-macos--linux-install)
  - [Option 4: Portable Release or Run from Source](#option-4-portable-release-or-run-from-source)
- [Free Browser Tools (No Login)](#free-browser-tools-no-login)
- [Features](#features)
  - [Dashboard, Full-Day Timeline & Study Heatmap](#dashboard-full-day-timeline--study-heatmap)
  - [Reports & Effort Telemetry](#reports--effort-telemetry)
  - [Highlights Suite](#highlights-suite)
  - [Adaptive Timetable & Goal Planner](#adaptive-timetable--goal-planner)
  - [Curriculum & DPPs Manager](#curriculum--dpps-manager)
  - [FSRS-6 Spaced Repetition Queue](#fsrs-6-spaced-repetition-queue)
  - [PYQ Grind Tracker](#pyq-grind-tracker)
  - [Onboarding, Effort Telemetry & Local Durability](#onboarding-effort-telemetry--local-durability)
- [Privacy & Local Data](#privacy--local-data)
- [Development](#development)
- [Contributing & Security](#contributing--security)
- [License](#license)

---

## Free Browser Tools (No Login)

Standalone, zero-install GATE prep utilities hosted alongside the web app:

- **[GATE CS/IT Syllabus Checklist](https://gatetrack.pages.dev/gate-cs-syllabus/)** — Interactive, printable checklist for 10 core subjects, 82 chapters, 464 lectures (~828h), 90 DPPs, and 63 tests. Progress saves in your browser.
- **[GATE CS/IT Marks Weightage & Study Hours](https://gatetrack.pages.dev/gate-cs-weightage/)** — Typical 5-year historical marks ranges (out of 100) compared side by side with lecture hours.
- **[GATE Exam Countdown & Study Pace Planner](https://gatetrack.pages.dev/gate-countdown/)** — Evergreen countdown with custom exam date, remaining hours, and revision buffer.
- **[FSRS-6 Retention & Interval Calculator](https://gatetrack.pages.dev/fsrs-calculator/)** — Interactive forgetting curve and next-interval preview across desired retention targets (85%–94%).

---

## Features

### Dashboard, Full-Day Timeline & Study Heatmap

Compact single-row hero banner paired with a shared 12:00 AM–12:00 AM **Full-Day Timeline**, unified **Study** sidebar navigation, an icon-only top-bar theme dropdown, standardized KPI rings, a yearly **Study Heatmap** (resets Jan 1) with 6 selectable flat hue-shifted palettes (**Ember Glow**, **GitHub Green**, **Nordic Cobalt**, **Abyssal Mint**, **Sunset Orchid**, **Graphite**), built-in stopwatch minutes in tooltips & **Done Today**, plus **Done Today & Next Wins**.

![Study Heatmap & Done Today](docs/screenshots/dashboard-heatmap.png)

### Reports & Effort Telemetry

Last.fm-style analytics view (`#reports`) combining **Built-in Stopwatch** and **TickTick Effort** tabs, 5 chamfered **Quick Facts** tiles (including selected day vs same weekday last week), Weekly/Monthly grouped period comparison bar charts, a 24-hour polar **Study Clock** with chronotype classification, a **Playback · 52-Week Hourly Ridgeline** plot, and built-in GateTrack stopwatch session logging with offline `localStorage` queueing.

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

- **On This Day (Prep Echoes):** 30/90/180/365-day prep echoes paired with current progress.

![On This Day (Prep Echoes)](docs/screenshots/on-this-day.png)

### Adaptive Timetable & Goal Planner

Interleaves multiple active subjects while preserving intra-subject order and gating DPPs on completed chapter lectures. Includes planned **tests** as a first-class option alongside Lectures and DPPs (`type: 'test'`, `includeTests` in Goal Planner, manual pinning & auto-scheduling), atomic block defer, closed-day rollover preservation, prerequisite sequencer, per-subject deadlines, EWMA pace calibration (`alpha = 0.35`), persistent close-day feedback, undo day closure, post-close item additions, and a persistent top-bar stopwatch capsule with resume and dismiss.

![Adaptive Timetable](docs/screenshots/timetable.png)

### Curriculum & DPPs Manager

Full CRUD for subjects, chapters, virtualized lecture lists (with planned vs. actual duration sync from the Timetable stopwatch), DPPs, planned tests (with default durations 180m/90m/60m), target hours, and Batch/Khazana source labels — with chapter batch tags driven from `programLabel` and a **Batch tags** visibility toggle.

![Curriculum & DPPs](docs/screenshots/curriculum.png)

### FSRS-6 Spaced Repetition Queue

Adaptive DSR scheduler with configurable desired retention (`85%–94%`, default `90%`), live next-interval previews (`Low` / `Med` / `High`), accessible `InfoTip` tooltips, lapse-repair workflows, editable completed/last-revised/review/history dates, inline completion sync between Timetable and Revision Queue, interleaved drills, and CSV / TSV (Sheets) export.

![FSRS-6 Revision Queue with Live Previews](docs/screenshots/revision.png)

### PYQ Grind Tracker

Subject Tracker with real indexed per-subject PYQ counts, quick `+1` / `+5` / `+10` logging, custom solved count entry (`SOLVED:` + `Set`), **Tests & Daily 15** (Daily 15 MCQ Challenge, Regular Mock, Custom Mock with presets & multi-year/difficulty/tag filters, non-overlapping Test Series), and a local-first PDF **Question Bank** (multi-year, exam, chapter, type, status, difficulty, bookmark & Descriptive filters, spoiler-free answer clearing on revisit, and verified answer key overrides). Supports downloading official `GATEOverflow/GO-PDFs` releases (including 2027 prereleases filtered to your active branch) or indexing a local read-only PDF folder (`GATE_RESOURCES_DIR`).

![PYQ Grind Tracker](docs/screenshots/pyq.png)

### Onboarding, Effort Telemetry & Local Durability

- **First-Time Onboarding & Guided Walkthroughs:** Setup wizard with selective syllabus template seeding, smart setup checklist, and sequential interactive tours across all primary views.
- **TickTick Effort Telemetry & One-Way Task Sync:** Stopwatch-only (`type=1`) session syncing inside **Reports & Effort** with automatic subject mapping, unassigned effort totals, and optional one-way **Timetable block → TickTick task sync**.
- **Keyboard Shortcuts & Mobile Polish:** `j`/`k` navigation, keyboard-accessible `InfoTip`/menus, batch actions, and zero horizontal overflow across all 8 views down to `390px`.
- **Local Durability & Diagnostics:** `fsync` Grandfather-Father-Son (7d / 4w / 12m) backup rotation, one-click backup integrity verification, and a diagnostics panel (including collapsible log tails and running build version, stamped git SHA, and build time).
- **Sanitized Subject Catalog Included:** Ships with a clean 11-subject GATE CS/IT syllabus template (`server/fixtures/subjectsTemplate.json` — 82 chapters, 464 lectures, durations, 90 DPPs, 63 planned tests) containing **zero personal progress, completion flags, notes, or logs**.

---

## Privacy & Local Data

| Path | Contents | Tracked by Git? |
| :--- | :--- | :--- |
| `server/data/db.json` | Your personal progress, completions, timetable, logs | **No** (`.gitignore`) |
| `server/data/backups/` | Automatic JSON backups created on major actions | **No** (`.gitignore`) |
| `server/data/pyq-index.json` & `server/data/pdfs/` | Local GATE Overflow PDF index manifest & optional downloaded PDFs | **No** (`.gitignore`) |
| `server/.env` | Your optional TickTick API token & `GATE_RESOURCES_DIR` path | **No** (`.gitignore`) |
| `server/fixtures/subjectsTemplate.json` | Public syllabus structure only (zero progress) | Yes |

Use **Settings → Export JSON** anytime to back up your personal `db.json` to your own drive.

---

## Development

```bash
npm run dev              # Concurrent Vite UI (:5173) + tsx API (:3001)
npm run check            # typecheck + unit/integration tests
npm run build            # Build client (dist/) + server (dist-server/)
npm run verify:ui        # Isolated API + headless CDP smoke check (temp db.json)
npm run check:server     # Confirm detached :3001 matches current HEAD
npm run sync:local       # Fast-forward main, rebuild, and restart detached server
```

---

## Contributing & Security

- Ask questions, share your setup, or propose syllabus templates for other GATE branches (**DA, ECE, EE, ME, CE**) in **[GitHub Discussions](https://github.com/UtsavMurudi/GateTrack/discussions)**.
- Report bugs or suggest features using the **[Issue templates](https://github.com/UtsavMurudi/GateTrack/issues/new/choose)**.
- See **[CONTRIBUTING.md](CONTRIBUTING.md)** for branch/PR workflow and **[CODING_STANDARDS.md](CODING_STANDARDS.md)** for review rules.
- Report security issues privately via **[SECURITY.md](SECURITY.md)**.
- Release history lives in **[CHANGELOG.md](CHANGELOG.md)**.

## License

[MIT](LICENSE) © 2026 Utsav Murudi
