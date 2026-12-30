# Changelog

All notable changes to **GateTrack** (**GATE Command Center**) are documented here.

## [2.1.1] - 2026-12-30

### Added
- **Zero-install browser personal workspace (`gatetrack.pages.dev`, #114):** Added a prominent **`Start My Workspace`** action in the Demo banner that clears sample data and opens the Onboarding Wizard (`setupDismissed: false`), plus **`Export JSON` / `Import JSON`** controls backed by `{ data }` restore support on `POST /sync/restore` (`src/demo/routes/syncAndSettings.ts`).
- **SEO, OpenGraph & PWA installability (#114):** Switched `og:image` / `twitter:image` to absolute `https://gatetrack.pages.dev/og-demo.png` (`1200×630` branded preview card), added `canonical`, `SoftwareApplication` JSON-LD, `public/robots.txt`, `public/sitemap.xml`, `public/manifest.webmanifest`, `public/icon.svg`, and enabled static-asset service worker caching in production web/demo builds.
- **Built-in sharing & macOS/Linux installer (#114):** Added **`Share / Copy`** (Web Share API with clipboard PNG fallback) and `gatetrack.pages.dev` attribution footer to **GATE Wrapped** PNG exports, footer attribution on **Stats Poster**, and `scripts/install.sh`.

### Changed
- **Evergreen `GateTrack` branding & GitHub Discussions (#114):** Set **GateTrack** as primary title and **GATE Command Center** as subtitle, removed hardcoded `2028` branding across user-facing metadata/docs/Wrapped fallback, enabled GitHub Discussions, and linked Discussions from `README.md`, `CONTRIBUTING.md`, and `.github/ISSUE_TEMPLATE/config.yml`.
- **README Quick Start & v2.1.0 screenshots (#113, #115):** Refreshed the remaining 5 Demo Workspace screenshots in `docs/screenshots/` and moved Quick Start above screenshots and feature details.
- **CI Node 24 actions (#112):** Bumped GitHub Actions workflows to Node 24 majors.

## [2.1.0] - 2026-12-30

### Added
- **Static browser demo mode (`gatetrack.pages.dev`, #61–#66, #81):** Full-year in-browser interactive demo powered by `src/demo/demoApi.ts` with static bundling, error boundary recovery, shortened quick tour (including Goal Planner step), and demo-only HTML title.
- **Flat hue-shifted Study Heatmap palettes (#107, #108):** Replaced the earned-foil ramp with 6 selectable flat hue-shifted palettes (**Ember Glow**, **GitHub Green**, **Nordic Cobalt**, **Abyssal Mint**, **Sunset Orchid**, **Graphite**), renamed **Contribution Graph / Study Calendar** to **Study Heatmap**, reset the grid yearly on Jan 1, and removed missed-block penalty tiles.
- **One-way TickTick timetable block → task sync (#74, #75):** Syncs scheduled timetable blocks to TickTick tasks with link persistence, serialized concurrency, raised timeouts, and settings controls (`TickTickTaskSyncPanel`).
- **Curriculum chapter batch tag toggle (#105):** Drives chapter batch tags from each subject's `programLabel` with a **Batch tags** visibility toggle.
- **Accessibility & keyboard navigation (#85):** Added global keyboard shortcuts, `j`/`k` row navigation, keyboard-accessible `InfoTip`/menus, thumb bars, and batch actions.

### Changed
- **Grouped sidebar & merged Reports & Effort (#80):** Reorganized navigation into **Study** (5 views) and **Insights** (**Reports & Effort**), merging **TickTick Effort** as a tab inside **Reports & Effort**.
- **Dashboard, mobile & design-system polish (#76–#79, #82–#84, #86, #88–#92, #94, #100):** Eliminated horizontal overflow across all 8 views at `390px`, unified button chrome and typography rhythm (`11px` floor, opaque badge fills, WCAG negative ink), removed duplicate hero KPIs/rows, restored the Revision Queue layout/colors with mobile sizing, preserved chamfered Quick Facts tiles in Reports, fixed undefined CSS tokens (`--ink-heading`, `--accent-cobalt`), and refreshed `DESIGN.md` / `design-full.md` / `design.json`.
- **Modular architecture & token reduction (#68, #104):** Split `App.tsx` and `RevisionView.tsx` into cohesive modules and trimmed redundant docs/code paths to reduce agent token burn.

### Fixed
- **GATE Grind Daily Aptitude sync & security (#106):** Included Daily Aptitude tests/question IDs/daily completion alongside regular General Aptitude, removed legacy CORS ingress, and added sync provenance logging.
- **Updater & release integrity (#73):** Enforced `package.json` / `package-lock.json` / tag version parity in `.github/workflows/release.yml`, verified built git SHA in `apply-update.mjs`, and eliminated supervisor restart race conditions.
- **Multi-wave bug-hunter & ponytail audits (#67, #70–#72, #95–#99):** Resolved dozens of confirmed runtime, logic, data-integrity, concurrency, and contract bugs across `server/services/`, `server/routes/`, `src/demo/routes/`, UI components, Revision, Timetable, store, and installer.

### CI, Testing & Docs
- Added `build:demo` and desktop + mobile `verify:ui` smoke checks in CI (#101).
- Added dynamic server-to-demo route parity enforcement test (#102).
- Documented scoped `bug-hunter` audits (#69), PowerShell `gh pr create --body-file` (#103), signed release tags (#109), and release doc updates (#110) in `AGENTS.md`.
- Refreshed `README.md` and Demo Workspace screenshots in `docs/screenshots/`.

## [2.0.1] - 2026-12-28

### Changed
- **Modular refactors & cleanup:** Split `ReportsView`, `DashboardView`, `TimetableView`, `OnboardingWizard`, `CurriculumView`, `RevisionView`, `SettingsView`, curriculum routes, highlights service, `App` helpers, and scheduler modules; removed Phase 7 Recall Roulette & AI while keeping Prep Echoes.

### Fixed
- **Auto-sync & Study Clock (#60):** Ignored runtime directories in auto-sync dirty checks, logged dirty files clearly, and animated the Study Clock.
- **Release SHA-256 enforcement & updater hardening:** Enforced `sha256:<64-hex>` asset digest verification in `.github/workflows/release.yml` and hardened rollback, SHA-256 checks, zip-slip protection, scripts, and `sw.js`.
- **Server, UI & audit fixes:** Resolved store recovery, sync, scheduler, validation, route, stopwatch, focus, modal, and view bugs (plus ponytail audit round 4 findings).

## [2.0.0] - 2026-12-26

### Added
- **Release update checker & one-click self-updater (#43):** Checks GitHub's latest release API (cached, zero telemetry, respects `GCC_DISABLE_UPDATE_CHECK=1`), displays a dismissible update banner and Settings update controls, and runs a detached updater worker (`scripts/apply-update.mjs`) for both portable zip and git-source installs with pre-flight safety checks, SHA-256 verification, atomic swap, restart, and Windows lock/mutex/polling-race hardening.
- **Retention decay forecast & forgetting curve (#44, #48):** Surfaces `R % · S d` recall sublines in the Revision Queue `Stage` column, adds a compact **All caught up · Next up** strip when 0 chapters are due, and adds a plain-English **Retention Outlook** panel in each chapter's drawer featuring an auto-zoomed, labeled `<ForgettingCurve />` SVG (goal line, Today marker, crossing ring, inline legend) and humanized whole-day milestone cards (`Your goal`, `80% · Fading`, `70% · Fuzzy`, `50% · Half-forgotten`).
- **Timetable & Focus Drawer confidence sync (#44):** Added optional `ScheduledBlock.confidence` persisted on completion, editable inline in Timetable's Today details and Focus Drawer without reverting completion, and synced with `POST /api/revision/:id/review` with backward-compatible fallback to revision history.

### Changed
- **Release packaging & docs (#39, #40, #41):** Bundled `scripts/apply-update.mjs` into the portable Windows release workflow, updated `README.md` with inline Demo Workspace screenshots beside each feature section, and documented the release-note screenshot convention in `AGENTS.md`.
- **Single-source retention goal (#48):** Removed the redundant custom target-retention slider from the Revision chapter drawer so **Settings → Desired Retention** remains the single source of truth.

### Fixed
- **TickTick active focus duration (#45):** Disambiguates live `/open/v1/focus?type=1` payloads (`duration` in ms, `pauseDuration` in s) from docs-spec seconds so paused time is excluded and per-session totals match TickTick's displayed duration.
- **TickTick nested task metadata & pruning (#46):** Extracts `taskId`, titles, and tags from nested `tasks[]` arrays when top-level fields are omitted and prunes sessions deleted in TickTick within the fetched date range on successful HTTP 200 syncs.
- **InfoTip formatting & badge spacing (#47):** Enabled `white-space: pre-line`, wider readable bubbles, cleaner focus-ring offsets, and deduplicated R/S/D tooltip lines.
- **Dashboard heatmap & corkboard typography (#42):** Stretched the activity heatmap full-width and dropped the Comic Sans fallback font on the corkboard.
- **All caught up strip layout (#49):** Fixed `.surface-card` flex direction so the **All caught up** strip lays out as a horizontal row.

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
