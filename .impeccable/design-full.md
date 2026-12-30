---
name: GATE Command Center (GateGrind Theme)
description: Dark-first engineer's workbench for GATE CS/DA preparation — obsidian canvas, cool steel-blue hairlines, JetBrains Mono precision, pill-vs-sharp geometry, and tactile stationery accents.
colors:
  canvas: "#090909"
  canvas-light: "#ffffff"
  surface: "#111111"
  surface-subtle-light: "#fafafa"
  surface-line: "#536477"
  surface-line-light: "#aab6c5"
  control-line: "#8a9db4"
  control-fill: "#243347"
  control-hover: "#304663"
  control-selected: "#263f60"
  control-selected-line: "#9ac5ff"
  ink-heading: "#ffffff"
  ink-heading-light: "#000000"
  ink-body: "#b0b8c2"
  ink-body-light: "#595959"
  ink-muted: "#9eb0c2"
  ink-muted-light: "#616161"
  steel-action: "#21569f"
  blue-action-line: "#a2c8fa"
  sky-pop: "#60a5fa"
  pop-yellow: "#ffe066"
  countdown-gold: "#ffe14d"
  blueprint-emerald: "#0f5c48"
  feedback-ice: "#193442"
  feedback-line: "#507185"
  feedback-accent: "#c3dfef"
  coral-ring: "#e5675f"
  whatsapp-mint: "#c4f5c8"
  status-positive: "#34d399"
  status-positive-bg: "#173a2b"
  status-negative: "#e5484d"
  status-negative-ink: "#ff8f94"
  status-negative-soft: "#341618"
  status-negative-ink-light: "#a61e1e"
  status-negative-soft-light: "#fdecec"
  kind-lecture-bg: "#15243b"
  kind-lecture-fg: "#7db5ff"
  kind-dpp-bg: "#0e272d"
  kind-dpp-fg: "#4fdbf0"
  kind-pyq-bg: "#1d2038"
  kind-pyq-fg: "#a5b4fc"
  kind-test-bg: "#291c38"
  kind-test-fg: "#d8b4fe"
  kind-revision-bg: "#321826"
  kind-revision-fg: "#f9a8d4"
  metal-mid: "#62747f"
  metal-line: "#667580"
  weightage-top-bar: "#7db5ff"
  weightage-bar: "#53728b"
typography:
  page-title:
    fontFamily: "JetBrains Mono, ui-monospace, Consolas, monospace"
    fontSize: "clamp(1.5rem, 2.6vw, 2.125rem)"
    fontWeight: 700
    lineHeight: 1.15
    letterSpacing: "0.02em"
  metric:
    fontFamily: "JetBrains Mono, ui-monospace, Consolas, monospace"
    fontSize: "20px"
    fontWeight: 700
    lineHeight: 1.1
    letterSpacing: "-0.02em"
  title:
    fontFamily: "JetBrains Mono, ui-monospace, Consolas, monospace"
    fontSize: "16px"
    fontWeight: 700
    lineHeight: 1.3
    letterSpacing: "0.015em"
  body:
    fontFamily: "JetBrains Mono, ui-monospace, Consolas, monospace"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.625
  nav:
    fontFamily: "JetBrains Mono, ui-monospace, Consolas, monospace"
    fontSize: "12.5px"
    fontWeight: 600
    lineHeight: 1.3
  meta:
    fontFamily: "JetBrains Mono, ui-monospace, Consolas, monospace"
    fontSize: "11.5px"
    fontWeight: 600
    lineHeight: 1.35
  label:
    fontFamily: "JetBrains Mono, ui-monospace, Consolas, monospace"
    fontSize: "11px"
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: "0.08em"
  display:
    fontFamily: "Inter Tight, -apple-system, BlinkMacSystemFont, Segoe UI, Roboto, sans-serif"
    fontSize: "48px"
    fontWeight: 700
    lineHeight: 1.05
  hand:
    fontFamily: "Caveat, Inter Tight, sans-serif"
    fontSize: "28px"
    fontWeight: 700
    lineHeight: 1.1
  pixel:
    fontFamily: "Jersey 10, JetBrains Mono, monospace"
    fontSize: "44px"
    fontWeight: 400
    lineHeight: 1
rounded:
  sharp: "0px"
  list-item: "6px"
  panel: "12px"
  card: "16px"
  feature: "20px"
  pill: "9999px"
spacing:
  gap-1: "6px"
  gap-2: "10px"
  gap-3: "14px"
  gap-4: "18px"
  card-pad: "20px"
  rail-width: "244px"
  rail-collapsed: "72px"
components:
  nav-pill-active:
    backgroundColor: "{colors.ink-heading}"
    textColor: "{colors.canvas}"
    typography: "{typography.nav}"
    rounded: "{rounded.pill}"
    padding: "8px 12px"
  button-primary:
    backgroundColor: "{colors.steel-action}"
    textColor: "{colors.ink-heading}"
    typography: "{typography.meta}"
    rounded: "{rounded.pill}"
    padding: "0 16px"
    height: "36px"
  button-danger:
    backgroundColor: "{colors.status-negative-soft}"
    textColor: "{colors.status-negative-ink}"
    typography: "{typography.meta}"
    rounded: "{rounded.pill}"
    padding: "0 12px"
    height: "32px"
  button-pop:
    backgroundColor: "{colors.pop-yellow}"
    textColor: "{colors.ink-heading-light}"
    typography: "{typography.body}"
    rounded: "{rounded.sharp}"
    padding: "10px 18px"
  button-rect:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.ink-heading}"
    typography: "{typography.label}"
    rounded: "{rounded.sharp}"
    padding: "8px 14px"
  surface-card:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink-heading}"
    rounded: "{rounded.card}"
    padding: "20px"
  stem-box:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.ink-heading}"
    rounded: "{rounded.sharp}"
    padding: "20px"
  feedback-callout:
    backgroundColor: "{colors.feedback-ice}"
    textColor: "{colors.feedback-accent}"
    rounded: "{rounded.feature}"
    padding: "20px"
  fact-tile:
    backgroundColor: "#121417"
    textColor: "{colors.ink-heading}"
    padding: "16px 18px"
  kbd-cap:
    backgroundColor: "{colors.control-fill}"
    textColor: "{colors.ink-heading}"
    typography: "{typography.label}"
    rounded: "{rounded.sharp}"
    padding: "0 6px"
    height: "22px"
  mobile-thumb-bar:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink-heading}"
    rounded: "{rounded.panel}"
    padding: "8px 10px"
  info-tip:
    backgroundColor: "{colors.feedback-ice}"
    textColor: "{colors.feedback-accent}"
    typography: "{typography.label}"
    rounded: "{rounded.panel}"
    padding: "10px 12px"
---

# Design System: GATE Command Center (GateGrind Theme)

## Overview
**Creative North Star: "The Engineer's Workbench"**

Modelled on **The GATE Grind**, this dark-first design system fuses the sharp, utilitarian precision of a compiler terminal with the warmth of physical engineering stationery. Monospace typography (`JetBrains Mono`) drives nearly every surface, table, badge, and control, while cool steel-blue hairlines (`#536477` in dark mode, `#aab6c5` in light mode) frame stark obsidian (`#090909`) and crisp paper-white (`#ffffff`) canvases overlaid with a subtle radial-masked `22px` dot-grid.

Unlike generic SaaS dashboards built on blurred purple gradients or soft gray cards, this system treats **tactile desk textures as first-class components**: triple-tier emerald cutting-mat blueprint grids (`#0f5c48`), corkboard mock-test pinboards with tilted pastel sticky notes in `Caveat`, brushed gunmetal/aluminum snapshot cards, chamfered matte metric tiles, and sharp Pop Yellow CTAs (`#ffe066`). Those expressive materials coexist with stripped-down, zero-distraction study frames (sharp `0px` stem boxes, cool slate-blue option rows, and calm emerald pace pills).

Every operational screen pairs high-contrast density with disciplined restraint: pill-shaped interactive controls (`9999px`) contrast against sharp structural frames (`0px`), hard neo-brutalist offset shadows (`3px 3px 0 #60a5fa`, `4px 4px 0 #ffffff`, `5px 5px 0 #091a24`) reward active state and key actions, and **every semantic badge fill is strictly opaque** so contrast stays at or above WCAG `4.5:1` across resting, hover, and selected row states.

**Key Characteristics:**
- **Dark-first stark canvas:** True obsidian (`#090909`) and charcoal (`#111111`) paired with exact paper-white (`#ffffff`) and `#fafafa` light-mode parity — zero fuzzy ambient glow orbs.
- **Cool steel-blue UI chrome:** Hairline borders (`#536477` dark / `#aab6c5` light) and blueprint-tinted control fills (`#243347` dark / `#edf3fa` light) replace generic neutral grays.
- **Monospace everywhere with an `11px` floor:** `JetBrains Mono` carries body, labels, navigation, tables, and uppercase titles with `tabular-nums`; no CSS `font-size` drops below `11px`.
- **Mandatory tactile accents:** Triple-nested emerald cutting-mat grids (`10px`/`50px`/`200px`), corkboards with sticky notes, brushed metal snapshot card, `#ffe066` brutalist pop actions, chamfered Quick Facts tiles, and the radial `22px` dot-grid.
- **Dual-corner geometry:** Pill buttons and tags (`9999px`) sit beside rounded containers (`12px–20px`), crisp `6px` list items, and sharp `0px` stem boxes, segmented switchers, keycaps, and utility CTAs.
- **Accessible interaction grammar:** Full keyboard navigation (`g` chords, `/`, `j/k` rows, `1/2/3` grading, `?` shortcuts dialog), click/tap + `Escape` tooltips, WAI-ARIA arrow-key menus, and sticky mobile thumb-zone bars on `Timetable` and `Revision`.

## Colors
Cool steel-blue chrome anchors obsidian and white canvases, reserving vivid accents strictly for focal actions and semantic state.

### Primary & Action
- **Obsidian Canvas / Ink Heading** (`#090909` / `#ffffff` dark; `#ffffff` / `#000000` light): Maximum contrast page ground and primary text.
- **Steel Action** (`#21569f` dark, `#1e4d8f` light primary button; border `#a2c8fa` dark / `#132f53` light): Primary pill buttons and interactive brand accents.
- **Sky Pop** (`#60a5fa` dark / `#1e4d8f` light ink): Active nav pill offset shadow, keyboard focus outline, text selection (`#60a5fa` bg / `#090909` ink), caret, and Reports current-week bars (`#60a5fa` dark / `#21569f` light).

### Secondary & Neutral Chrome
- **Surface Line** (`#536477` dark / `#aab6c5` light): All card, panel, sidebar, and divider hairlines.
- **Control Line & Fill** (`#8a9db4` border / `#243347` fill / `#304663` hover / `#263f60` selected dark; `#6e8095` / `#edf3fa` / `#deeafa` / `#d6e8fc` light): Resting, hovered, and active control surfaces.
- **Ink Secondary & Tertiary** (`#b0b8c2` / `#9eb0c2` dark; `#595959` / `#616161` light): Readable metadata, captions, and eyebrows.
- **Brushed Metal** (`#62747f` mid / `#667580` line dark; `#d2d9df` / `#a4adb5` light): Settings system-snapshot header card.

### Stationery, Reports & Semantic Tokens
- **Pop Yellow & Countdown Gold** (`#ffe066` / `#ffe14d`, ink `#181203`): One focal `.btn-pop` CTA per view, countdown pill, and active segmented tab.
- **Blueprint Emerald** (`#0f5c48`, border `#58c2a5`): Triple-nested cutting-mat banner panels.
- **Feedback Ice** (`#193442` bg / `#507185` border / `#c3dfef` ink / `#091a24` shadow dark; `#d5eaf4` / `#233c49` light): Callout panels and `InfoTip` bubbles.
- **Positive Status** (`#34d399` ink / `#173a2b` bg / `#204e3a` hi dark; `#0f5c48` / `#e7f6ee` / `#ccebd9` light): Completed indicators, pace-up deltas, and stopwatch series.
- **Negative Status (Accessible Opaque Pair)** (`#e5484d` accent / `#ff8f94` ink / `#341618` opaque soft / `#8a3035` border dark; `#c92a2a` / `#a61e1e` / `#fdecec` / `#e09b9b` light): Danger buttons, overdue badges, and negative Reports deltas (red is reserved strictly for negative deltas in Reports).
- **Reports & Effort Palette (`reports.css`):** Sky/steel-blue bars (`--rpt-bar-cur: #60a5fa` dark / `#21569f` light), muted slate prior-week bars (`#243347` / `#d6e8fc`), emerald average line & stopwatch series (`#34d399` / `#0f5c48`), matte tile surface (`#121417` / `#f3f6fa`), and negative delta badge (`#ff8f94` / `#b91c1c`).
- **Timetable Block-Kind Semantic Palette (Opaque Fills):**
  - Lecture: `#15243b` bg / `#7db5ff` fg / `#3b6ea5` border / `#60a5fa` bar (light: `#e8f1fd` / `#1d4ed8` / `#93c5fd`).
  - DPP: `#0e272d` bg / `#4fdbf0` fg / `#1e6e7d` border / `#22d3ee` bar (light: `#e6f9fc` / `#0e7490` / `#67e8f9`).
  - PYQ: `#1d2038` bg / `#a5b4fc` fg / `#4a5199` border / `#818cf8` bar (light: `#eef0ff` / `#4338ca` / `#a5b4fc`).
  - Test: `#291c38` bg / `#d8b4fe` fg / `#6c4799` border / `#c084fc` bar (light: `#f5ecff` / `#7e22ce` / `#d8b4fe`).
  - Revision: `#321826` bg / `#f9a8d4` fg / `#8a3d66` border / `#f472b6` bar (light: `#fdebf3` / `#be185d` / `#f9a8d4`).

### Named Rules
- **The Steel-Blue Hairline Rule.** Every card border, input stroke, and control surface derives from cool slate blues (`#536477`–`#9ac5ff` dark, `#aab6c5`–`#235a94` light) — never muddy warm grays or generic `#333333`/`#e5e7eb` dividers.
- **The Stark Canvas Rule.** Page backgrounds stay pure obsidian (`#090909`) in dark mode and pure white (`#ffffff`) in light mode. Visual richness comes from deliberate tactile panels (dot-grid, cutting-mat, corkboard, brushed metal), never blurry background glow orbs.
- **The Pop-With-Purpose Rule.** Reserve `#ffe066` Pop Yellow, `#e5675f` Coral Ring, and `#c4f5c8` Mint for one clear focal signal per view (primary action, active toggle, or discovery prompt). Study and Reports content stays cool steel-blue, emerald (positive/stopwatch), and crimson (negative deltas only).
- **The Opaque Semantic Fill Rule.** Every status and block-kind badge fill uses a solid opaque background paired with tuned ink (`--status-negative-ink`, `--kind-*-fg`) so text maintains `≥ 4.5:1` contrast regardless of parent row hover or selection tint.

## Typography
**Primary / UI Font:** `JetBrains Mono` (`ui-monospace, Consolas, monospace`) with `tabular-nums` on every metric, countdown, timer, and table cell.
**Accent Fonts:** `Inter Tight` (rare hero display), `Caveat` (tilted corkboard sticky notes), and `Jersey 10` (rare single-word pixel moments).

### Hierarchy
- **Page Title** (`700`, `clamp(1.5rem, 2.6vw, 2.125rem)`, line-height `1.15`, tracking `0.02em`, uppercase, `text-wrap: balance`): Single `<h1>` per operational view (sidebar brand uses `<span>`, closed modals use `<h2>`).
- **Metric** (`700`, `20px–22px`, line-height `1.1`, tracking `-0.02em`, `tabular-nums`): Quick Facts values, ring centers, and summary counters.
- **Title** (`700`, `16px`, line-height `1.3`, tracking `0.015em`, uppercase, `text-wrap: balance`): `.surface-card-title` headers across cards and panels.
- **Body** (`400`, `14px`, line-height `1.625`): Explanations, question stems, and list copy.
- **Navigation** (`600`, `12.5px`, line-height `1.3`): Sidebar pills and primary menu items.
- **Meta / Control** (`600`, `11.5px–12.5px`, line-height `1.35`): Action buttons (`sm` `11.5px` / `md` `12.5px` / `lg` `13.5px`), compact badges, and table rows.
- **Label / Eyebrow** (`600`, `11px`, line-height `1.3`, tracking `0.08em`, uppercase): Section eyebrows, `.kbd-cap` keycaps, `InfoTip` bubbles, and chart axes — **`11px` is the strict CSS minimum across `src/styles/`**.
- **Handwritten Note** (`700`, `28px`, line-height `1.1`, `Caveat`): Corkboard sticky-note callouts only.

### Named Rules
- **The Monospace Everywhere Rule.** Keep `JetBrains Mono` as the default font for all UI chrome, data tables, buttons, and uppercase titles. Reserve `Inter Tight` for hero/display scale, `Caveat` for physical sticky notes, and `Jersey 10` for rare single-word pixel moments.
- **The `11px` Micro-Text Floor.** No stylesheet rule in `src/styles/` drops below `11px`. Domain acronyms such as `FSRS` and `EWMA` stay visible wherever paired with explicit labels or interactive `InfoTip` tooltips.

## Layout
Persistent collapsible sidebar (`--rail-width: 244px`, collapsed `72px`) paired with a responsive 12-column bento workspace (`max-width: 1480px`, padding `18px 24px 36px`, bento gap `16px`).

- **Grouped Sidebar Navigation:** `STUDY` (`Dashboard`, `Curriculum & DPPs`, `Timetable`, `PYQ Grind`, `Revision Queue`), `INSIGHTS` (`Reports & Effort` unifying `Built-in Stopwatch` and `TickTick Effort` via a sharp `.seg` switcher), and footer `Settings`.
- **Dashboard Balance:** 2×2 subject ring grid for 4 subjects (`DashboardRingsGrid`), compact `104px` progress ring box with 2-line `Up next:` clamp, 4-anchor heatmap legend (`Missed`, `Partial`, `Base`, `Less…More`), and `gap-3` vertical rhythm.
- **Spacing Scale:** `gap-1: 6px`, `gap-2: 10px`, `gap-3: 14px`, `gap-4: 18px`, card padding `20px`.
- **Breakpoints:**
  - `<= 1200px`: `col-span-3/4` → 6 cols; `col-span-5/7/8` → 12 cols; `.grid-4` → 2 cols.
  - `<= 1024px`: Sidebar converts to slide-over drawer (`position: fixed`, backdrop overlay); `.mobile-menu-btn` shown; workspace padding `14px 16px 32px`.
  - `<= 640px`: All bento spans stack to 12 cols; `.grid-2/3/4` stack to 1 col; `.top-bar-divider` and `.top-bar-target` hide; `.mobile-bottom-nav` (5-column sticky bottom nav) and `.mobile-thumb-bar` (docked at `bottom: calc(64px + env(safe-area-inset-bottom, 0px))`) appear; `.workspace-main` reserves `padding-bottom: 132px`. Zero horizontal overflow (`scrollWidth === 390` verified on all 8 views at `390×844`).

## Elevation & Depth
Flat `1px` steel-blue hairlines carry everyday structure; hard-edged offset shadows are earned by active, pop, and feedback elements only.

### Shadow Vocabulary
- **Ambient Surface (`--shadow-card`):** `0 12px 34px -16px rgba(0, 0, 0, 0.7)` dark / `0 12px 34px -20px rgba(20, 37, 63, 0.35)` light — elevated cards and `.mobile-thumb-bar`.
- **Primary Button Bevel (`--shadow-btn-primary`):** `inset 0 1px 0 rgba(162, 200, 250, 0.35), 0 4px 14px -4px rgba(0, 0, 0, 0.6)` dark / `none` on light primary pill.
- **Active Nav Offset (`--shadow-nav-active`):** `3px 3px 0 #60a5fa` — active sidebar pill and `.skip-link` focus state.
- **Brutalist Pop Offset (`--shadow-pop`):** `4px 4px 0 var(--text-primary)` (white in dark, black in light; `5px 5px 0` hover, `1px 1px 0` active).
- **Feedback Card Offset (`--shadow-feedback`):** `5px 5px 0 #091a24` dark / `5px 5px 0 #233c49` light (`4px 4px 0` on `InfoTip` bubbles).
- **Hover Pop Offset (`--shadow-hover-pop`):** `3px 3px 0 var(--text-primary)` — sharp utility CTA hover.
- **Modal Depth (`--shadow-modal`):** `0 24px 64px -16px rgba(0, 0, 0, 0.85), 0 0 0 1px var(--surface-line)`.

### Named Rules
- **The Earned Offset Rule.** Hard offset shadows (`3px`, `4px`, `5px`) belong exclusively to active navigation pills, `.skip-link`, `#ffe066` pop CTAs, hovered sharp utility buttons, and feedback/tooltip surfaces. Standard content cards stay flat with `1px` steel-blue hairlines.

## Shapes
Intentional geometric tension separates interactive pills from sharp technical frames.

- **Pills (`9999px`):** Action buttons (`.action-btn`), nav pills, `.skip-link`, metadata badges, and status pills.
- **Sharp Frames (`0px`):** Question/focus `.stem-box`, `.btn-pop`, `.btn-rect`, `.seg` segmented switchers (`Built-in Stopwatch | TickTick Effort`), `.kbd-cap` keycaps, and custom scrollbars (`8px` thin, `0px` thumb).
- **Chamfered Metric Tiles (`.rpt-fact-tile`):** `clip-path: polygon(0 0, calc(100% - 14px) 0, 100% 14px, 100% 100%, 0 100%)` on Reports Quick Facts summary tiles (preserved signature geometry).
- **Containers:** `6px` for `.ui-list-item` rows, `12px` for inputs/tooltips/`.mobile-thumb-bar`/compact blueprints, `16px` for `.surface-card` and `.corkboard-panel`, `20px` for `.feedback-callout`.
- **Responsive Wrapping:** Multi-token badges inside narrow cards (`ActiveRevisionCard`) set `max-width: 100%; white-space: normal; line-height: 1.35` so pills never escape `.stem-box` on `390px` phones.

## Components
- **Buttons (`controls.css`):** Mechanical pill CTAs (`.action-btn`, sizes `sm 32px` / `md 36px` / `lg 42px`, `active: scale(0.97) translateY(1px)`, `disabled: opacity 0.45`). Variants: `default`, `primary` (steel blue), `danger` (opaque negative fill/ink), `ghost`. **No decorative status dots on plain utility buttons** (`Reload`, `Refresh`); `Close Day` uses `variant={closed ? 'default' : 'primary'}` consistently across Dashboard and Timetable.
- **Brutalist Pop & Utility Rect (`.btn-pop` / `.btn-rect`):** Sharp `0px` CTAs — `.btn-pop` reserves `#ffe066` for one hero action per view (e.g. PYQ `Run Sample Sync`, Dashboard banner CTA, Revision `Mark High`).
- **Segmented Switcher (`.seg`):** Sharp `0px` toggle used for `Reports & Effort` (`Built-in Stopwatch | TickTick Effort`) and filter modes.
- **Navigation Rail & Mobile Bottom Nav:** Active pill gets solid ink fill (`#ffffff` dark / `#000000` light) + `3px 3px 0 #60a5fa`. On `<= 640px`, 5-item `.mobile-bottom-nav` stays pinned bottom with `44px` minimum tap targets.
- **Sticky Mobile Thumb Bar (`.mobile-thumb-bar`):** Docked immediately above `.mobile-bottom-nav` on `Timetable` (`+ ADD ITEM` | `Close Day`) and `Revision` (active chapter | `Low` / `Med` / `High`).
- **Batch Selection Checkboxes:** `RevisionView` rows carry batch-grade checkboxes; `TodayPlanCard` pending rows pair a compact `14px` cobalt-accented batch-defer checkbox (`title="Select for batch defer"`) beside the larger `20px` square complete toggle so the two affordances read distinctly.
- **Inline Tooltip (`InfoTip`):** Supports hover, focus-within, **and click/tap toggle** (`aria-expanded`, `Escape` and outside-click dismiss). On `<= 640px`, renders as a fixed bottom sheet (`left: 12px; right: 12px; bottom: calc(74px + env(safe-area-inset-bottom, 0px))`).
- **Overflow Menu & Theme Switch (`OverflowMenu`, `ThemeSwitch`):** Full WAI-ARIA keyboard support (`ArrowUp`, `ArrowDown`, `Home`, `End`, `Escape` with focus restore to trigger). Secondary CSV/TSV/JSON exports and imports tuck cleanly inside `<OverflowMenu>`.
- **Keyboard Shortcuts (`useGlobalShortcuts.ts`, `ShortcutsModal.tsx`):** `.skip-link` jumps to `#main-content`; `g d/c/t/p/r/o/e/s` navigate views; `/` focuses `[data-shortcut-search="true"]`; `j`/`k` traverse `[data-kbd-row="true"]` with `2px solid #60a5fa` `.is-kbd-focused` outline; `1`/`2`/`3` grade active Revision card; `?` opens the shortcuts dialog styled with sharp `0px` `.kbd-cap` badges.
- **Surface Card & Chamfered Fact Tile:** Flat `16px` hairline card (`.surface-card`) with `16px` uppercase title; matte chamfered `.rpt-fact-tile` for Quick Facts metrics with `±0m` neutral delta rendering and `.rpt-skel` shimmer (`role="status"`, `aria-busy`).
- **Tactile Panels:** Triple-nested emerald `.blueprint-panel` (`10px`/`50px`/`200px`), `.corkboard-panel` with pastel `Caveat` `.note-card` items, `.feedback-callout` steel-ice panel, and brushed metal Settings snapshot card (`Backups · Guides` grouped actions).
- **Revision Grading Affordances:** `ActiveRevisionCard` shows a neutral `● Last: Low/Med/High` dot badge (never a misleading `✓` checkmark or `aria-pressed` on action triggers), and table rows strip row-level checkmarks for parity.

## Do's and Don'ts
### Do:
- **Do** lead with dark mode (`#090909` canvas, `#111111` surface, `#ffffff` ink) and maintain exact light-mode parity (`#ffffff` canvas, `#fafafa` subtle, `#000000` ink).
- **Do** use cool steel-blue hairlines (`#536477` dark / `#aab6c5` light) and blueprint-tinted control fills (`#243347` dark / `#edf3fa` light) across every interactive shell.
- **Do** keep opaque semantic fills for all status and block-kind badges (`--status-negative-soft`/`--status-negative-ink`, `--kind-*-bg`/`--kind-*-fg`) so contrast stays `≥ 4.5:1` on every row state.
- **Do** keep `JetBrains Mono` with `tabular-nums` as the default font and enforce the `11px` minimum CSS `font-size` floor.
- **Do** preserve the chamfered `clip-path` on `.rpt-fact-tile`, the sky/steel-blue Reports palette (red for negative deltas only), and labeled `FSRS`/`EWMA` metrics paired with `InfoTip` tooltips.
- **Do** keep keyboard accessibility intact: `.skip-link`, `InfoTip` click/tap + `Escape`, WAI-ARIA arrow-key menus with focus restore, and global shortcuts (`g` chords, `/`, `j/k`, `1/2/3`, `?`).
- **Do** keep `390×844` mobile views at zero horizontal overflow (`scrollWidth === 390`) with `.mobile-thumb-bar` and `padding-bottom: 132px`.
- **Do** respect `prefers-reduced-motion: reduce` across transitions, sticky-note rotations, and shimmer states.

### Don't:
- **Don't** add blurred neon SaaS glow orbs or viewport-wide `backdrop-filter: blur(...)` sheets; keep canvases stark (`#090909` / `#ffffff`).
- **Don't** replace cool steel-blue borders (`#536477` / `#aab6c5`) with flat neutral grays (`#27272a`, `#333333`, `#e5e7eb`).
- **Don't** soften `.stem-box`, `.seg`, `.kbd-cap`, `.btn-rect`, or `.btn-pop` corners with rounded radii — keep those sharp at `0px`.
- **Don't** drop CSS `font-size` below `11px` or use translucent alpha badge fills that lose contrast over hovered or selected rows.
- **Don't** put decorative status dots on plain utility buttons (`Reload`, `Refresh`) or `✓` checkmarks on grading action triggers.
- **Don't** scatter `#ffe066` Pop Yellow or `Jersey 10` pixel typography across dense tables; reserve `#ffe066` for one focal action per view.
- **Don't** let multi-word pill badges use unbreakable `white-space: nowrap` inside narrow mobile cards (`<= 640px`).
- **Don't** animate routine clicks slower than `240ms` — interactions must feel crisp and mechanical.
