---
name: "GATE Command Center (GateGrind Theme)"
description: "Dark-first engineer's workbench with cool steel-blue hairlines, JetBrains Mono precision, pill-vs-sharp geometry, and tactile stationery accents."
colors:
  canvas: "#090909"
  canvas-subtle: "#111111"
  surface: "#111111"
  surface-line: "#536477"
  ink-heading: "#ffffff"
  ink-body: "#a3a3a3"
  ink-muted: "#8c8c8c"
  ink-inverse: "#000000"
  steel-action: "#21569f"
  blue-action-line: "#a2c8fa"
  primary-line: "#607c99"
  sky-pop: "#60a5fa"
  control-fill: "#243347"
  control-hover: "#304663"
  control-selected: "#263f60"
  control-selected-line: "#9ac5ff"
  control-line: "#8a9db4"
  pop-yellow: "#ffe066"
  countdown-gold: "#ffe14d"
  countdown-ink: "#181203"
  blueprint-emerald: "#0f5c48"
  feedback-ice: "#193442"
  feedback-line: "#507185"
  feedback-accent: "#c3dfef"
  coral-ring: "#e5675f"
  whatsapp-mint: "#c4f5c8"
  correct-emerald: "#173a2b"
  correct-emerald-hi: "#204e3a"
  error-crimson: "#e5484d"
  weightage-top-bar: "#7db5ff"
  weightage-bar: "#53728b"
  metal-mid: "#62747f"
  metal-line: "#667580"
typography:
  display:
    fontFamily: "'Inter Tight', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif"
    fontSize: "clamp(2.5rem, 4.6vw, 4.125rem)"
    fontWeight: 700
    lineHeight: 1.05
    letterSpacing: "-0.025em"
  headline:
    fontFamily: "'JetBrains Mono', ui-monospace, Consolas, monospace"
    fontSize: "2rem"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "0.02em"
  title:
    fontFamily: "'JetBrains Mono', ui-monospace, Consolas, monospace"
    fontSize: "1.125rem"
    fontWeight: 700
    lineHeight: 1.375
    letterSpacing: "-0.01em"
  body:
    fontFamily: "'JetBrains Mono', ui-monospace, Consolas, monospace"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.625
    letterSpacing: "0em"
  label:
    fontFamily: "'JetBrains Mono', ui-monospace, Consolas, monospace"
    fontSize: "0.6875rem"
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: "0.08em"
  nav:
    fontFamily: "'JetBrains Mono', ui-monospace, Consolas, monospace"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: "0em"
  meta:
    fontFamily: "'JetBrains Mono', ui-monospace, Consolas, monospace"
    fontSize: "0.75rem"
    fontWeight: 500
    lineHeight: 1.4
    letterSpacing: "0em"
  explanation:
    fontFamily: "'JetBrains Mono', ui-monospace, Consolas, monospace"
    fontSize: "0.9375rem"
    fontWeight: 400
    lineHeight: 1.6
    letterSpacing: "0em"
  stem:
    fontFamily: "'JetBrains Mono', ui-monospace, Consolas, monospace"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.55
    letterSpacing: "0em"
  metric:
    fontFamily: "'JetBrains Mono', ui-monospace, Consolas, monospace"
    fontSize: "1.25rem"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "-0.02em"
  page-title:
    fontFamily: "'JetBrains Mono', ui-monospace, Consolas, monospace"
    fontSize: "1.75rem"
    fontWeight: 700
    lineHeight: 1.15
    letterSpacing: "-0.02em"
  hand:
    fontFamily: "'Caveat', cursive"
    fontSize: "1.5rem"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "0em"
  pixel:
    fontFamily: "'Jersey 10', 'JetBrains Mono', monospace"
    fontSize: "clamp(3.5rem, 6.7vw, 6rem)"
    fontWeight: 400
    lineHeight: 0.95
    letterSpacing: "0.02em"
rounded:
  none: "0px"
  xs: "4px"
  md: "12px"
  lg: "16px"
  xl: "20px"
  pill: "9999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  base: "16px"
  lg: "24px"
  xl: "32px"
  2xl: "48px"
  section: "64px"
components:
  button-primary:
    backgroundColor: "{colors.steel-action}"
    textColor: "{colors.ink-heading}"
    rounded: "{rounded.pill}"
    padding: "10px 18px"
    typography: "{typography.nav}"
  button-primary-hover:
    backgroundColor: "{colors.control-hover}"
    textColor: "{colors.ink-heading}"
    rounded: "{rounded.pill}"
    padding: "10px 18px"
  button-pop:
    backgroundColor: "{colors.pop-yellow}"
    textColor: "{colors.ink-inverse}"
    rounded: "{rounded.none}"
    padding: "10px 18px"
    typography: "{typography.title}"
  button-utility-rect:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.ink-heading}"
    rounded: "{rounded.none}"
    padding: "8px 14px"
    typography: "{typography.label}"
  nav-pill:
    backgroundColor: "transparent"
    textColor: "{colors.ink-body}"
    rounded: "{rounded.pill}"
    padding: "6px 12px"
    typography: "{typography.nav}"
  nav-pill-active:
    backgroundColor: "{colors.ink-heading}"
    textColor: "{colors.canvas}"
    rounded: "{rounded.pill}"
    padding: "6px 12px"
    typography: "{typography.nav}"
  surface-card:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink-body}"
    rounded: "{rounded.lg}"
    padding: "20px"
  option-row:
    backgroundColor: "{colors.control-fill}"
    textColor: "{colors.ink-heading}"
    rounded: "{rounded.md}"
    padding: "12px 16px"
    typography: "{typography.body}"
  option-row-selected:
    backgroundColor: "{colors.control-selected}"
    textColor: "{colors.ink-heading}"
    rounded: "{rounded.md}"
    padding: "12px 16px"
    typography: "{typography.body}"
  input-field:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink-heading}"
    rounded: "{rounded.md}"
    padding: "10px 14px"
    typography: "{typography.body}"
  tag-pill:
    backgroundColor: "{colors.control-fill}"
    textColor: "{colors.ink-heading}"
    rounded: "{rounded.pill}"
    padding: "4px 10px"
    typography: "{typography.label}"
  stem-box:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.ink-heading}"
    rounded: "{rounded.none}"
    padding: "20px"
    typography: "{typography.body}"
  feedback-card:
    backgroundColor: "{colors.feedback-ice}"
    textColor: "{colors.feedback-accent}"
    rounded: "{rounded.xl}"
    padding: "20px"
  info-tip:
    backgroundColor: "{colors.feedback-ice}"
    textColor: "{colors.feedback-accent}"
    rounded: "{rounded.md}"
    padding: "8px 10px"
    typography: "{typography.label}"
---

# Design System: GATE Command Center (GateGrind Theme)

## Overview
**Creative North Star: "The Engineer's Workbench"**

Modelled directly on **The GATE Grind** (`https://thegategrind.online/`), this dark-first design system fuses the sharp, utilitarian precision of a compiler terminal with the unmistakable warmth of physical engineering stationery. Monospace typography (`JetBrains Mono`) drives nearly every surface, table, badge, and control, while cool steel-blue hairlines (`#536477` in dark mode, `#aab6c5` in light mode) frame stark obsidian (`#090909`) and crisp paper-white (`#ffffff`) canvases.

Unlike generic SaaS dashboards built on blurred purple gradients or soft gray cards, this system embraces **tactile desk textures as first-class components**: triple-tier emerald cutting-mat blueprint grids (`#0f5c48`), corkboard mock-test pinboards with tilted pastel sticky notes in `Caveat`, brushed gunmetal/aluminum referral cards, halftone dot masks, radial `22px` dot-grids, and occasional holographic pixel wordmarks (`Jersey 10`). Those expressive materials coexist harmoniously with stripped-down, zero-distraction study frames (sharp `0px` stem boxes, cool slate-blue option rows, and calm emerald pace timers).

Every interface alternates intentionally between high-contrast density and focused calm: pill-shaped interactive controls (`9999px`) pop against square structural frames (`0px`), and hard neo-brutalist offset shadows (`3px 3px #60a5fa`, `4px 4px 0 #ffffff`) reward active state and key actions without noisy animation.

**Key Characteristics:**
- **Dark-first stark canvas:** True obsidian (`#090909`) and crisp charcoal (`#111111`) paired with pure paper-white (`#ffffff`) and `#fafafa` light mode — zero fuzzy ambient glow orbs.
- **Cool steel-blue UI chrome:** Hairline borders (`#536477` dark / `#aab6c5` light) and blueprint-tinted control fills (`#243347` dark / `#edf3fa` light) replace generic neutral grays.
- **Monospace everywhere:** `JetBrains Mono` carries body, labels, navigation, tables, and uppercase headings, contrasted selectively with `Inter Tight` display titles, `Caveat` sticky notes, and `Jersey 10` pixel accents.
- **Mandatory tactile accents:** Emerald cutting-mat grids, corkboards with pushed-pin sticky notes, brushed metal surfaces, `#ffe066` brutalist pop actions, halftone dots, and radial dot-grids are active members of the visual language.
- **Dual-corner geometry:** Pill buttons and tags (`9999px`) live beside rounded shells (`12px–20px`) and deliberate sharp `0px` stem boxes, segmented controls, and utility CTAs.
- **Three-tier depth:** Soft ambient card elevation, cool liquid-glass bevels on primary actions, and crisp hard-edge offset shadows on active/pop elements.

## Colors
A stark dark-first palette grounded in obsidian, pure white ink, and cool blueprint steel blues, electrified by purposeful stationery accents rather than gradients.

### Primary
- **Obsidian Canvas** (`#090909`, light `#ffffff`): Full-bleed page background (`--bg`). Provides zero-distraction ink contrast for long study sessions.
- **Charcoal Surface** (`#111111`, light `#ffffff`): Primary container background for `.site-surface` cards, modals, and subtle bands (`--surface`, `--bg-subtle`; light `--bg-subtle` is `#fafafa`).
- **Ink Heading** (`#ffffff`, light `#000000`): Maximum-contrast headings, active nav pill fills, and `1px` editorial/stem borders (`--text-h`, `--border`, `--accent`).
- **Steel Action Blue** (`#21569f`, border `#a2c8fa` dark / `#132f53` light): Primary solid blue glass action button (`.site-glass-action`, contribute/primary CTAs).
- **Signature Sky Pop** (`#60a5fa`, light heat-on `#bfdbfe`): Iconic `3px 3px #60a5fa` offset shadow on active nav pills and heat-map active tiles (`--heat-on`).

### Secondary (Cool Steel-Blue Control & Chrome System)
- **Surface Line** (`#536477`, light `#aab6c5`): Cool slate-blue `1px` hairline border framing cards and shells (`--surface-line`).
- **Control Line** (`#8a9db4`, light `#6e8095`): Crisp border for inputs, dropdown triggers, and interactive chips (`--control-line`).
- **Primary Line** (`#607c99`, light `#597693`): Accent-tinted border for primary UI containers (`--primary-line`).
- **Control Fill** (`#243347`, light `#edf3fa`): Resting background for option bars (`.site-answer`), filter chips, and dropdown triggers (`--control-fill`).
- **Control Hover** (`#304663`, light `#deeafa`): Hover fill for controls and list choices (`--control-hover`).
- **Control Selected** (`#263f60`, light `#d6e8fc`): Active/selected option or answer fill (`--control-selected`).
- **Control Selected Line** (`#9ac5ff`, light `#235a94`): High-contrast `1px` border confirming selection (`--control-selected-line`).
- **Body Ink** (`#a3a3a3`, light `#7f7f7f`): Default prose copy and inactive nav links (`--text`).
- **Muted Ink** (`#8c8c8c`, light `#6b6b6b`): Timestamps, secondary metadata, and footer labels (`--muted`).
- **Heat Off / Future** (`#ffffff24` / `#ffffff0f` dark; `#0000008c` / `#0000001c` light): Activity heatmap empty and upcoming cell fills.

### Tertiary (Mandatory Tactile & Stationery Accents)
- **Pop Yellow** (`#ffe066`): Neo-brutalist action fill for `.btn-pop`, active segmented buttons (`.seg-btn[aria-selected="true"]`), and offset arrow links, paired with `#000000` ink and a `4px 4px 0` offset shadow.
- **Countdown Gold** (`#ffe14d`, border `#ffed9d`, ink `#181203`): Urgent hero/exam countdown pill (`.home-countdown`).
- **Blueprint Emerald** (`#0f5c48`): Deep cutting-mat surface overlaid with triple-nested white grid lines (`10px` at `#ffffff1a`, `50px` at `#ffffff38`, `200px` at `#ffffff80`).
- **Feedback Ice** (`#193442`, border `#507185`, accent `#c3dfef`; light `#d5eaf4`, border/ink `#233c49`): Square offset-shadow feedback and highlight cards (`.paper-feedback`).
- **Coral Ring** (`#e5675f`): Subtle `1px` attention ring for rare discovery or warning prompts.
- **WhatsApp Mint** (`#c4f5c8`, border `#537558`): Tactile mint share/community pill button.
- **Brushed Metal Mid** (`#62747f`, border `#667580`; light mid `#d2d9df`, border `#a4adb5`): Gunmetal (dark) / aluminum (light) diagonal gradient card (`.gt-share`).
- **Correct Emerald** (`#173a2b` to `#204e3a`, result card tint `#0b1d15`): Calm translucent green gradient for the Study Mode Pace Timer pill and verified correct-answer feedback state.
- **Error Crimson** (`#e5484d`; Tailwind `red-500` `oklch(63.7% 0.237 25.331)` / `red-600` `oklch(57.7% 0.245 27.325)`): Wrong answers, destructive states, and `.btn-exit:hover`.
- **Weightage Bars** (`#7db5ff` top / `#53728b` rest in dark; `#427caf` top / `#96b3cb` rest in light): Horizontal topic-weightage bars.

### Named Dark/Light Parity Reference
| Token | Dark Mode (`.dark`, Primary) | Light Mode (`:root`) |
|---|---|---|
| `--bg` | `#090909` | `#ffffff` |
| `--surface` | `#111111` | `#ffffff` |
| `--bg-subtle` | `#111111` | `#fafafa` |
| `--text-h` / `--border` | `#ffffff` | `#000000` |
| `--text` | `#a3a3a3` | `#7f7f7f` |
| `--muted` | `#8c8c8c` | `#6b6b6b` |
| `--surface-line` | `#536477` | `#aab6c5` |
| `--control-fill` | `#243347` | `#edf3fa` |
| `--control-hover` | `#304663` | `#deeafa` |
| `--control-selected` | `#263f60` | `#d6e8fc` |
| `--control-selected-line` | `#9ac5ff` | `#235a94` |
| `--control-line` | `#8a9db4` | `#6e8095` |
| `--blue-action-line` | `#a2c8fa` | `#132f53` |
| `--paper-feedback` bg / line | `#193442` / `#507185` | `#d5eaf4` / `#233c49` |
| `--weightage-top-bar` / `--weightage-bar` | `#7db5ff` / `#53728b` | `#427caf` / `#96b3cb` |

### Named Rules
**The Steel-Blue Hairline Rule.** Every card border, input stroke, and control surface derives from cool slate blues (`#536477`–`#9ac5ff` dark, `#aab6c5`–`#235a94` light) — never muddy warm grays or generic `#333333`/`#e5e7eb` dividers.

**The Stark Canvas Rule.** Page backgrounds stay pure obsidian (`#090909`) in dark mode and pure white (`#ffffff`) in light mode. Visual richness comes from deliberate tactile panels (dot-grid, cutting-mat, corkboard, brushed metal), never blurry background glow orbs.

**The Pop-With-Purpose Rule.** Reserve `#ffe066` Pop Yellow, `#e5675f` Coral Ring, and `#c4f5c8` Mint for one clear focal signal per view (primary action, active toggle, or discovery prompt). Study/reading content stays cool steel-blue, emerald (correct), and crimson (wrong).

## Typography
**Primary UI & Body Font:** `JetBrains Mono` (`400`, `500`, `600`, `700`, `italic 500`) — monospace across navigation, prose, tables, inputs, and uppercase page titles for unmistakable engineering-tool clarity and natural tabular numeric alignment.

**Display / Hero Sans:** `Inter Tight` (`500`, `650`, `700`) — tight, confident neo-grotesque headlines for hero statements and large editorial feature titles.

**Tactile Accent Fonts:** `Caveat` (`600`, `700`) for tilted pastel sticky notes and handwritten desk annotations; `Jersey 10` (`400`) exclusively for rare holographic rainbow-foil pixel hero wordmarks (such as `"ORGANIZED."`). Math expressions render via **KaTeX** (`.katex`, `font-size: 1.05em`, color `#ffffff` dark / `#000000` light).

### Hierarchy
- **Display Hero (`Inter Tight`, `700`, `clamp(2.5rem, 4.6vw, 4.125rem)`, `1.05` line-height, `-0.025em` tracking):** Landing and flagship hub hero headlines (`36px` mobile → `clamp(30px, 5vw, 46px)` tablet → `clamp(40px, 4.6vw, 66px)` desktop).
- **Pixel Wordmark (`Jersey 10`, `400`, `clamp(3.5rem, 6.7vw, 6rem)`, `0.95` line-height, `0.02em` tracking):** Single-word holographic showcase accents only.
- **Headline (`JetBrains Mono`, `700`, `2rem` / `32px`, `1.2` line-height, `0.02em` tracking, uppercase):** Subpage section titles (`PREVIOUS YEARS`, `SYLLABUS`, `TEST CENTRE`, `MY PLAN`, `TIMETABLE`).
- **Title (`JetBrains Mono`, `700`, `1.125rem` / `18px`, `1.375` line-height, `-0.01em` tracking):** Card headers, modal titles, and branch/session headings.
- **Body (`JetBrains Mono`, `400`, `0.875rem` / `14px`, `1.625` line-height):** Question stems (`16px` customizable in Study Mode), explanations (`15px`), and dense operational lists.
- **Nav (`JetBrains Mono`, `400` resting / `700` active, `0.75rem–0.8125rem` / `12px–13px`, `1.5` line-height):** Single-row navigation pills and primary controls.
- **Label / Eyebrow (`JetBrains Mono`, `600`, `0.625rem–0.6875rem` / `10px–11px`, `1.25` line-height, `0.06em–0.12em` tracking, uppercase):** Metadata tags, card eyebrows, and table headers.
- **Meta / Compact UI (`JetBrains Mono`, `500`, `0.75rem` / `12px`, `1.4` line-height):** Compact pills, badges, tabular rows, and secondary controls.
- **Explanation / Stem (`JetBrains Mono`, `400`, `0.9375rem–1rem` / `15px–16px`):** Reading-surface explanations (`15px`) and question stems (`16px`).
- **Metric / Page Title (`JetBrains Mono`, `700`, `1.25rem–1.75rem` / `20px–28px`):** Compact stat readouts (`20px`) and main view titles (`28px`).
- **Handwritten Note (`Caveat`, `700`, `1.5rem` / `24px`, `1.2` line-height):** Sticky notes on corkboards, hub shortcuts, and human margin callouts.

**Study / Reading Font Switcher:** Long-form reading and study views expose 5 selectable reading families (`JetBrains Mono`, `Ubuntu`, `Cascadia`, `Sans`, `Serif`) with independent stem (`16px`), option (`15px`), and explanation (`15px`) sizing.

**Mobile Zoom Calibration:** Match GateGrind's compact mobile scaling rhythm (`zoom: 0.9` at `<= 640px`, `zoom: 0.85` at `<= 380px`) only when monospace tables or pills would otherwise crowd narrow viewports; verify touch targets remain comfortable.

### Named Rules
**The Monospace Everywhere Rule.** Keep `JetBrains Mono` as the default font for all UI chrome, data tables, buttons, and uppercase titles. Reserve `Inter Tight` for hero/display scale, `Caveat` for physical sticky notes, and `Jersey 10` for rare single-word pixel moments — never mix them inside dense form controls or body paragraphs.

## Layout
- **Top Bar Shell (GateGrind Native):** Sticky full-width header (`52.8px` tall on desktop `1440px`). Left: compact geometric brand mark. Center: single-row `nav-pill` strip. Right: compact Sun/Moon pill toggle, notification bell with count badge, and sharp `0px` utility CTA button (`SIGN IN` / primary shell action). On mobile (`<= 640px`), stack into a compact utility bar above a horizontally scrollable pill row with an overflow chevron.
- **Collapsible Rail Adaptation (GATE Command Center):** When retaining the persistent left sidebar (`.side-rail`, `244px` expanded / `72px` collapsed), apply the exact GateGrind chrome: solid obsidian (`#090909`) or `#111111` background with a `1px solid #536477` right hairline (no heavy blur), and `nav-pill` items using the signature solid-white active fill + `3px 3px #60a5fa` offset shadow.
- **Container & Grids:** Centered container capped at `72rem` (`1152px`, Tailwind `max-w-6xl`) with comfortable horizontal gutters (`16px` mobile, `24px–32px` desktop). Branch/hub indexes use `2-column` grids; year/mock/test-series hubs use `3-column` grids (`gap-4` / `16px` to `gap-6` / `24px`). Search and Notes views pair a narrow left complementary filter sidebar with the main scrollable feed.
- **Distraction-Free Study Mode Shell:** Dedicated minimal header (logo, settings gear, `FULL SCREEN`, `EXIT`), breadcrumbs (`GATE > Subject > Topic`), floating right-aligned green Pace Timer pill (`1:30 target` countdown with pause/reset/collapse), centered reading column, and sticky bottom action bar (progress bar + `Save`, `Report`, `PREV`, `SKIP`, `SUBMIT ANSWER` / `NEXT QUESTION`).
- **Spacing Rhythm:** Base unit `4px` (`4px`, `8px`, `12px`, `16px`, `24px`, `32px`, `48px`, `64px`). Generous vertical breathing room separates alternating dark/light or textured bands (`48px–64px`), while operational card internals stay compact (`12px–20px` padding, `8px–14px` stack gaps).
- **Responsive Breakpoints:** `380px` (compact phone), `640px` (phone/tablet threshold), `1024px` (sidebar drawer threshold), `1200px` (multi-column bento wrap), `1440px` (desktop target).

## Elevation & Depth
This design uses a crisp, tactile three-tier depth system — never soft Material drop-shadows everywhere or fuzzy glowing glass blurs.

### Shadow Vocabulary
- **Ambient Surface (`--surface-shadow`):** `0 12px 34px -16px #000000b3` (dark) / `0 12px 34px -20px #14253f59` (light). Applied softly to elevated `.site-surface` cards, popovers, and modals.
- **Liquid Glass Bevel (`.home-glass-button--smoke`):** `inset 0 1px 2px #ffffffcc, inset 0 -1px 3px #49618533, 0 5px 16px #00000044` paired with light `backdrop-filter: blur(6px)`. Reserved for hero/primary glass pills, not whole page shells.
- **Active Nav Offset (`.nav-pill-active`):** `3px 3px 0 #60a5fa`. The signature GateGrind active indicator on navigation pills.
- **Brutalist Pop Offset (`.btn-pop`):** `4px 4px 0 #ffffff` (dark) / `4px 4px 0 #000000` (light). Applied to bold yellow call-to-action buttons and active segmented toggles.
- **Feedback Card Offset (`.paper-feedback`):** `5px 5px 0 #091a24` (dark) / `5px 5px 0 #233c49` (light). Gives tactile callout squares physical paper-stack thickness.
- **Hover Pop Offset (`.gt-btn:hover`):** `3px 3px 0 #ffffff` (dark) / `3px 3px 0 #000000` (light).

### Mandatory Tactile Surface Textures
- **Radial Dot-Grid (`.hero-dots`):** Crisp `22px` repeating dots with a radial fade mask behind hero/header zones.
- **Emerald Cutting-Mat Grid (`.blueprint`):** Deep `#0f5c48` fill with triple-nested white grid lines (`10px` at `#ffffff1a`, `50px` at `#ffffff38`, `200px` at `#ffffff80`). Use on strategy, blueprint, or high-leverage planning modules.
- **Corkboard & Tilted Sticky Notes:** Textured pinboard container holding pastel sticky notes (`yellow`, `sky-blue`, `mint-green`) with subtle rotation (`-2deg` to `2deg`), red pushpins or translucent tape strips, and `Caveat` titles. On hover, notes un-tilt smoothly to `rotate(0deg) translateY(-4px)`.
- **Graph-Paper Backing:** Fine faint coordinate grid behind hub navigation notes or diagnostic widgets.
- **Brushed Metal Card (`.gt-share`):** Dark gunmetal diagonal metallic sheen (`linear-gradient(125deg, #3b4853, #788892 16%, #374852 32%, #1f2f3b 45%, #62747f 60%, #94a5b0 72%, #344753 88%, #566b79)`) with `#667580` border (light mode uses brushed aluminum `#bec6cc`–`#f9fcff` with `#a4adb5` border).
- **Halftone Dot Overlay:** Subtle halftone pattern mask across featured announcement or sky banners (starry gradient `#060c1d → #0e1b3d → #142a57` dark; `#6ab8d8 → #8fd0e6 → #a9dcec` light).

### Named Rules
**The Earned Offset Rule.** Hard offset shadows (`3px`, `4px`, `5px`) are earned exclusively by active navigation pills, `#ffe066` pop CTAs, hovered tactile buttons, and feedback callout squares. Standard content cards stay flat with `1px` steel-blue hairlines and optional ambient `--surface-shadow`.

## Shapes
A deliberate **dual-corner contrast** powers GateGrind's unmistakable silhouette:
- **Pill-first interactive controls (`9999px`):** Default radius (`--button-radius`) for all standard buttons, `.nav-pill`, `.site-choice`, `.site-tag`, countdown badges, and the floating Pace Timer pill.
- **Rounded containers (`12px–20px`):** `.site-surface` cards and panels use `16px` (`1rem`); `.site-field`, `.site-dropdown-trigger`, `.site-answer` option rows, and share actions use `12px` (`0.75rem`); `.gt-share` and `.paper-feedback` feature cards use `20px`.
- **Intentional sharp corners (`0px–4px`):** Question/data stem boxes inside Study/Practice views, the top-bar `SIGN IN` / utility button, `.seg` segmented controls, `.btn-pop`, `.btn-exit`, and custom scrollbar thumbs use crisp `0px` corners. Code blocks and weightage bar tracks use `4px`.
- **Hairline discipline:** UI containers use `1px solid #536477` (dark) / `#aab6c5` (light); stem boxes, tables, and brutalist pop elements step up to `1px solid #ffffff` (dark) / `#000000` (light).

## Components
Lead every component with its exact role, shape, color roles, padding, and interactive states.

### Top Navigation Pill (`.nav-pill`)
Compact single-line navigation trigger balancing CLI clarity with a playful active pop.
- **Shape & Padding:** Full pill (`9999px`), `6px 12px`, `JetBrains Mono` `12px–13px`.
- **Resting:** Transparent background, `#a3a3a3` text (light `#7f7f7f`).
- **Hover:** Subtle surface tint (`color-mix(in srgb, #7db5ff 9%, var(--surface))`), text shifts to `#ffffff` (light `#000000`).
- **Active (`.nav-pill-active`):** Solid `#ffffff` fill with `#090909` bold text (`700`) and hard `3px 3px 0 #60a5fa` offset shadow (light: `#000000` fill, `#ffffff` text, same `#60a5fa` shadow).

### Inline Tooltip (`InfoTip`)
Compact hover/focus explanation popover for domain metrics such as `EWMA α`.
- **Shape & Padding:** Circular `Info` icon trigger; bubble uses `12px` radius, `8px 10px` padding, `max-width: 260px`, `1px solid #507185` border, and `4px 4px 0 #091a24` offset shadow.
- **Colors:** `#193442` Feedback Ice background, `#c3dfef` Feedback Accent text (light mode uses `--feedback-ice` / `--feedback-accent`).
- **States:** Revealed on `:hover` and `:focus-within` (`150ms` opacity + slight `4px` translate); supports `above` / `below` placement and `start` / `center` / `end` alignment to stay inside overflow containers; linked via `aria-describedby` + `role="tooltip"`.

### Primary Steel Action Button (`.site-glass-action`)
The authoritative submit, sync, or primary conversion trigger.
- **Shape & Padding:** Full pill (`9999px`), `10px 18px`, `JetBrains Mono` `13px`.
- **Colors:** `#21569f` background, `#ffffff` text, `1px solid #a2c8fa` border (light `#132f53`).
- **States:** Light bevel highlight; hover lifts tint toward `#304663` with crisp border brightening; focus-visible shows a clear `2px` `#9ac5ff` outline offset `2px`.

### Brutalist Pop Button (`.btn-pop`)
High-energy yellow square trigger for key actions (`Start`, `Try now`, `Generate`).
- **Shape & Padding:** Sharp `0px` corners, `10px 18px`, `1px solid #000000` border, `4px 4px 0 #ffffff` shadow (light `4px 4px 0 #000000`).
- **Colors:** `#ffe066` background, `#000000` bold text.
- **Hover / Active:** Translates down-right slightly to compress shadow on active press; `.btn-exit:hover` flips to `#e5484d` Error Crimson.

### Utility Rectangular CTA (`SIGN IN` / Secondary Bar Action)
Stark editorial button contrasting against the pill navigation strip.
- **Shape & Padding:** Sharp `0px` corners, `8px 14px`, `1px solid #ffffff` (light `#000000`), uppercase `11px` tracked `JetBrains Mono`.
- **Hover:** Inverts fill/text cleanly or applies `3px 3px 0 #ffffff` offset shadow.

### Surface Card (`.site-surface`)
The foundational container across dashboards, paper lists, and syllabus trackers.
- **Shape & Padding:** `16px` radius, `20px` padding (`16px` compact), `1px solid #536477` (light `#aab6c5`), `#111111` fill (light `#ffffff`), optional `--surface-shadow`.
- **Interactive Variant (`.site-surface-link`):** Hover smoothly shifts fill to `color-mix(in srgb, #7db5ff 9%, var(--surface))` and border to `color-mix(in srgb, #4387cc 55%, var(--text-h))` over `150ms`.

### Input Field & Dropdown (`.site-field`)
Cool steel-blue inputs and selects that keep forms calm and scannable.
- **Shape & Padding:** `12px` radius, `10px 14px`, `1px solid #8a9db4` (light `#6e8095`), `#111111` fill (light `#ffffff`), `#ffffff` text (light `#000000`).
- **Focus:** Border shifts to `#9ac5ff` (light `#235a94`) with crisp focus ring — no heavy glow.

### Segmented Toggle (`.seg` / `.seg-btn`)
Binary or compact mode switcher (`By paper` / `By subject`, `Weekly` / `Monthly` / `Final`).
- **Shape & Padding:** Sharp `0px` outer frame (`1px solid #ffffff` dark / `#000000` light); active segment fills with `#ffe066` Pop Yellow and `#000000` bold text.

### Option Rows (`.site-answer`) & Sharp Stem Box
Signature study/quiz pairing balancing readability and clarity.
- **Stem Box:** Sharp `0px` corners, `1px solid #ffffff` (light `#000000`), `#090909` fill (light `#ffffff`), `20px` padding, KaTeX math inline.
- **Option Row (Resting):** `12px` radius, `12px 16px`, `#243347` fill (light `#edf3fa`), `#ffffff` text (light `#000000`).
- **Hover:** Shifts to `#304663` (light `#deeafa`).
- **Selected (`aria-pressed="true"`):** Shifts to `#263f60` (light `#d6e8fc`) with inset `1px` `#9ac5ff` (light `#235a94`).
- **Correct / Wrong:** Correct wraps feedback in `#0b1d15` emerald tint with check badge; Wrong applies `#e5484d` crimson border/feedback.

### Floating Pace Timer Pill
Calm live-session countdown anchored top-right inside Study/Focus mode.
- **Shape & Padding:** Full pill (`9999px`), compact horizontal row with circular SVG progress ring + pulsing live dot + monospace countdown + pause/reset/collapse icon buttons.
- **Colors:** Deep emerald gradient `#173a2b` → `#204e3a`, crisp `#ffffff` tabular numerals.

### Feedback & Callout Square (`.paper-feedback`)
Tactile offset-shadow card for tips, study prompts, and diagnostic callouts.
- **Shape & Padding:** `20px` radius, `20px` padding, `1px solid #507185` (light `#233c49`), `5px 5px 0 #091a24` shadow (light `5px 5px 0 #233c49`).
- **Colors:** `#193442` background, `#c3dfef` accent/button (light `#d5eaf4` background, `#233c49` button).

### Tactile Sticky-Note Card (`.note-card`)
Physical desk-metaphor card used on hub/mock/sprint launchers.
- **Shape & Details:** Pastel sticky-note fill (yellow, sky-blue, mint-green) with subtle tilt (`-2deg` to `2deg`), pushed-pin or translucent tape header, mounted on a corkboard or graph-paper backing. Title renders in `Caveat` (`700`, `24px`); metadata/controls stay `JetBrains Mono`.
- **Hover:** Smoothly straightens to `rotate(0deg) translateY(-4px)`.

### Weightage Progress Bar & Brushed Metal Card
- **Weightage Widget:** `#111111` inner panel with `4px`-radius horizontal bar tracks; top-priority topics fill `#7db5ff` (light `#427caf`), secondary topics fill `#53728b` (light `#96b3cb`).
- **Brushed Metal Card (`.gt-share`):** `20px` radius, gunmetal metallic gradient (`#3b4853`–`#94a5b0` dark / `#bec6cc`–`#f9fcff` light), `#667580` border, crisp pill CTA.

### Motion Grammar
- **Theme switch:** `background-color 200ms, color 200ms`.
- **Controls:** `150ms` transitions on `color`, `background-color`, `border-color`, `box-shadow`, `opacity`.
- **Page entrance:** `.page-transition` `240ms cubic-bezier(0.2, 0.7, 0.2, 1)`.
- **Scroll reveal:** `650ms` ease-out; **sticky-note un-tilt:** `180ms` ease-out; **result pop:** spring `cubic-bezier(0.34, 1.56, 0.64, 1)`.
- **Accessibility:** Always wrap ambient motion, float loops, and transforms cleanly in `@media (prefers-reduced-motion: reduce)`.

## Do's and Don'ts

### Do:
- **Do** lead with dark mode (`#090909` canvas, `#111111` surface, `#ffffff` ink) and support exact light-mode parity (`#ffffff` canvas, `#fafafa` subtle, `#000000` ink).
- **Do** use cool steel-blue hairlines (`#536477` dark / `#aab6c5` light) and tinted control fills (`#243347` dark / `#edf3fa` light) across every interactive shell.
- **Do** use `JetBrains Mono` as the primary UI, body, badge, and tabular-numeric font across the entire app.
- **Do** actively integrate the tactile accents — emerald cutting-mat (`#0f5c48`), corkboard sticky notes (`Caveat`), brushed metal card (`.gt-share`), radial dot-grid (`22px`), halftone banners, and `#ffe066` brutalist pop actions — on hub, launcher, milestone, and planning modules.
- **Do** keep Study/Focus/Exam reading surfaces calm by using sharp `0px` stem boxes, cool slate-blue option rows (`12px` radius), and the deep emerald Pace Timer pill.
- **Do** pair pill controls (`9999px`) against deliberate sharp `0px` frames for GateGrind's signature visual tension.
- **Do** preserve `3px 3px 0 #60a5fa` strictly for the active nav pill and `4px 4px 0` / `5px 5px 0` hard offset shadows for pop/feedback elements.
- **Do** respect `@media (prefers-reduced-motion: reduce)` for sticky-note rotations, float loops, and spring transitions.

### Don't:
- **Don't** add blurred neon purple/indigo SaaS background orbs or `backdrop-filter: blur(20px)` glass sheets across the entire viewport; keep canvases stark (`#090909` / `#ffffff`).
- **Don't** replace cool steel-blue borders (`#536477` / `#aab6c5`) with flat neutral grays (`#27272a`, `#333333`, `#e5e7eb`).
- **Don't** soften question stem boxes, segmented toggles, or `.btn-pop` CTAs with `16px` rounded corners — keep those sharp at `0px`.
- **Don't** scatter `#ffe066` Pop Yellow or `Jersey 10` pixel typography across dense data tables or every card; keep each purposeful and high-impact.
- **Don't** overload tilted sticky notes inside tight tabular rows where horizontal alignment matters; reserve sticky notes for hub/launcher/mock/sprint pinboards.
- **Don't** animate transitions slower than `260ms` on everyday clicks — interactions must feel instantaneous and mechanical.
