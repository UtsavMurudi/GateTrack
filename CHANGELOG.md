# Changelog

All notable changes to **GATE Command Center** are documented here.

## [1.1.0] - 2026-12-25

### Added
- First-time onboarding setup wizard, selective syllabus template seeding API, smart setup checklist, and sequential interactive guided walkthroughs across all app features (#19).
- Table of contents in `README.md` (#12).
- `tsconfig.tests.json`, typed extension core declaration (`extension/gategrind-api-core.d.ts`), `scripts/check-server.mjs` stale-build guard, and isolated `GCC_DATA_DIR`/`GCC_DIST_DIR` support in `scripts/verify-ui.mjs` (#15).
- Collapsible diagnostic log tails viewer in Settings and pagination-cap warnings in `extension/gategrind-api-core.js` (#20).
- Opt-in local dev worktree auto-sync scripts (`scripts/sync-local.ps1`, `install-autosync.ps1`, `uninstall-autosync.ps1`, `launch-sync-hidden.vbs`) with non-admin scheduled task registration (#21, #22).

### Fixed
- Prevented and healed colliding scheduled block IDs when rebuilding days with retained locked/completed blocks (#13).
- Fixed timezone-offset activity bucketing, malformed backup/store validation, no-op GATE Grind sync backup churn, `reopenDay` overwriting later closed days, `handleDeferBlock` ordering, revision Undo FSRS/history restoration, and 3-pass PYQ draft handling; added inline Low/Med/High grading on Dashboard revision blocks (#14).
- Added catch-all JSON 500 handler, cleaned `dist-server/` before builds, unified PYQ and test deduplication keys, hardened UTC offset validation, and fixed `prereqs` null safety and `replayPaceHistory` execution in `closeDay` (#17, #18).
- Fixed `OnboardingWizard` draft reset loop and exam date guard, validated `masteryWeights`, `fsrs`, `pyq-passes`, and nested subject structures, fixed heatmap `planDay` credit, synced duplicate pinned blocks in `closeDay`, added 15s timeout to TickTick API calls, added a running-server check to `scripts/install.ps1`, avoided extra backup double-writes, cleaned stale `*.tmp` files, and deduplicated the extension auto-sync loop (#20).

### Removed
- Removed unused `Lecture.notesUrl` field (#17).
- Removed unused regex alias engine (`aliasMapper.ts`) in favor of canonical name/code matching in `subjectMatch.ts` (#18).

## [1.0.3-hotfix] - 2026-12-25

- Fixed GATE Grind sync to include General Aptitude, parse test `questionDetails`, add retry backoff, and support direct API key sync (#11).

## [1.0.3] - 2026-12-25

- Automated standards checks, tightened `AGENTS.md`, and enabled unused TypeScript checks (#9).
- Expanded earned-foil heatmap tiers, synced revision completion, added post-close undo, and refreshed `README.md` with Demo Workspace screenshots (#10).

## [1.0.2] - 2026-12-25

- Preserved intra-subject timetable order and gated DPPs on chapter lectures (#4).
- Pruned AS-06/SY-04/MH-04 and daily notes; upgraded heatmap to a 365-day foil grid (#5).
- Fixed light-mode contrast and foil heatmap colors (#6).
- Added editable completed, last-revised, review, and history dates in Revision (#7).
- Added persistent close-day feedback on Timetable, Dashboard, and modal (#8).

## [1.0.1] - 2026-12-24

- Added fsync GFS backup rotation, self-test verification, and diagnostics (#1).
- Implemented 24 roadmap improvements across Waves 1–4 (#2).
- Updated GitHub repository references to `GateTrack` (#3).

## [1.0.0] - 2026-12-24

- Local-first GATE 2028 preparation hub (React 19 + Express + TypeScript).
- Dark-first GateGrind workbench UI (Dashboard, Curriculum & DPPs, Timetable, PYQ Grind, Revision, TickTick, Settings).
- Adaptive timetable with EWMA pace tracking, goal planning, per-subject deadlines, and stopwatch-to-curriculum duration sync.
- Spaced repetition queue (`[3, 7, 14, 30, 60, 120, 180, 240]` day stages) with confidence-based scheduling.
- Authenticated GATE Grind API sync via Zen Browser extension, Violentmonkey/Tampermonkey userscript, and bookmarklet (token never leaves site tab).
- TickTick Stopwatch-only (`type=1`) effort telemetry.
- Sanitized 11-subject GATE CS/IT syllabus template (`server/fixtures/subjectsTemplate.json` via `npm run seed:subjects`) with zero personal progress.
- Automated `npm run check` (`typecheck` + `test` + `check:extension`), GitHub Actions CI, portable Windows release workflow, and zero-dependency UI smoke verifier (`scripts/verify-ui.mjs`).
