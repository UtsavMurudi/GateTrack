# Changelog

All notable changes to **GATE Command Center** are documented here.

## [1.2.0] - 2026-12-26

### Added
- **Study Reports tab (`#reports`) & stopwatch telemetry (#28, #30):** Last.fm-style Study Reports view with 24-hour polar Study Clock, Weekly/Monthly period comparison bar charts, Quick Facts tiles (including selected day vs same weekday last week from #29), a 52-week hourly ridgeline plot, and built-in GateTrack stopwatch session capture.
- **Highlights suite (#32):** Added GATE Wrapped (5-slide keyboard-navigable deck with PNG share export), Letterboxd-style Stats Poster (Month/Year/All-Time with print styling), and On This Day echoes with weighted 60s Recall Roulette, backed by read-only `/api/highlights/{wrapped,poster,on-this-day}` endpoints.
- **Shared day timeline & compact shell (#31):** Extracted `FullDayTimeline` and mounted it below a compact single-row Dashboard hero banner; simplified the top bar with an icon-only theme dropdown.
- **FSRS-6 live interval previews & tooltips (#27):** Added `previewIntervals` (`low`/`medium`/`high`) on enriched revision rows, consistent `Low / Med / High` grading labels, and accessible `InfoTip` tooltips across Revision and Settings.
- **Planned tests in Timetable & Goal Planner (#34):** Added `type: 'test'` blocks (`testId`, `includeTests`, default durations 180m/90m/60m) with manual pinning, auto-scheduling, and goal tracking.
- **App version & build metadata in Settings (#24, #36):** Displayed app version, git SHA, and build time; stamped `dist-server/.build-sha` during `npm run build:server` so `/api/health` and `check:server` accurately report the built commit.

### Changed
- **Tooling, CI & standards (#26, #36):** Streamlined PR template (`Summary` / `Evidence` / `Merge Danger`), added `'reports'` tab to `scripts/verify-ui.mjs` and ran `--api-only` in CI, expanded `tests/standards.test.ts` (version parity, `NAV_KEYS` parity, `sessionStorage`/`toLocale*`, `fsUtils`), documented `extension/content/gategrind-tracker.js` as auto-generated, deduplicated date helpers into `server/services/dateUtils.ts`, added highlights integration tests, and split `StudyClockWheel.tsx` and `StudyRidgelineChart.tsx` out of `ReportsView.tsx`.
- **Stricter API validation (#35):** Out-of-range settings bounds, revision `stageIndex`, and invalid planned-test durations now return HTTP `400` instead of silently clamping or ignoring bad inputs.

### Fixed
- **Closed-day rollover (#25):** Added shared `assignedKeysForDay(plan)` helper so same-day recalculations and future-day backfills preserve unfinished `pending` blocks rolled forward from a closed day.
- **Audit & reliability fixes (#33, #35):** Synced checked/unchecked revision blocks in `closeDay`, fixed EWMA backfill initialization, persisted offline stopwatch segments in `localStorage`, surfaced built-in stopwatch minutes in heatmap tooltips and Done Today, fixed All-Time Stats Poster lecture-hour fallback to sum all completed lectures per subject, propagated `srDesiredRetention` to all `sortRevisionsByUrgency()` calls, and deduplicated sync/mirroring/delta helpers.
- **Bug-hunter audit fixes (#37):** Gated `FocusDrawer` completion confirmation and stopwatch pause on server `PATCH` success, added atomic `POST /api/timetable/days/:date/blocks/:blockId/defer`, seeded `activeSubjectIds` in Demo Workspace, added prototype-key/ISO-date guard on block `PATCH`, validated numeric/date/`masteryWeights` settings in `normalizeLoadedDb`, included undated `pyqLogs` in All-Time Stats Poster, and aligned `TargetHoursPanel`'s empty-`chapterIds` fallback with `plannerImport.ts`.

### Removed
- Removed the `cors` / `@types/cors` dependencies in favor of direct headers inside the existing `isAllowedOrigin` middleware (#35).
- Removed unused `countdown` prop from `TimetableView` (#35).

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
