# Changelog

All notable changes to **GATE Command Center** are documented here.

## [1.0.0] - 2026-12-24

- Local-first GATE 2028 preparation hub (React 19 + Express + TypeScript).
- Dark-first GateGrind workbench UI (Dashboard, Curriculum & DPPs, Timetable, PYQ Grind, Revision, TickTick, Settings).
- Adaptive timetable with EWMA pace tracking, goal planning, per-subject deadlines, and stopwatch-to-curriculum duration sync.
- Spaced repetition queue (`[3, 7, 14, 30, 60, 120, 180, 240]` day stages) with confidence-based scheduling.
- Authenticated GATE Grind API sync via Zen Browser extension, Violentmonkey/Tampermonkey userscript, and bookmarklet (token never leaves site tab).
- TickTick Stopwatch-only (`type=1`) effort telemetry.
- Sanitized 11-subject GATE CS/IT syllabus template (`server/fixtures/subjectsTemplate.json` via `npm run seed:subjects`) with zero personal progress.
- Automated `npm run check` (`typecheck` + `test` + `check:extension`), GitHub Actions CI, portable Windows release workflow, and zero-dependency UI smoke verifier (`scripts/verify-ui.mjs`).
