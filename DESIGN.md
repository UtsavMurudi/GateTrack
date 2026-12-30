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

<!-- impeccable:design-map -->
Name: GATE Command Center (GateGrind Theme)
Colors: primary: ink-heading #ffffff; secondary: surface-line #536477; tertiary: pop-yellow #ffe066; neutral: canvas #090909; primary: steel-action #21569f; primary: blue-action-line #a2c8fa (+34 more in the sidecar)
Fonts: JetBrains Mono (page-title, metric, title, body, nav, meta, label); Inter Tight (display); Caveat (hand); Jersey 10 (pixel)
Type sizes: page-title clamp(1.5rem, 2.6vw, 2.125rem), metric 20px, title 16px, body 14px, nav 12.5px, meta 11.5px, label 11px, display 48px, hand 28px, pixel 44px
Spacing: gap-1 6px, gap-2 10px, gap-3 14px, gap-4 18px, card-pad 20px, rail-width 244px, rail-collapsed 72px
Radius: sharp 0px, list-item 6px, panel 12px, card 16px, feature 20px, pill 9999px
North Star: "The Engineer's Workbench"
Elevation:
- Ambient Surface (`--shadow-card`): 0 12px 34px -16px rgba(0, 0, 0, 0.7)
- Primary Button Bevel (`--shadow-btn-primary`): inset 0 1px 0 rgba(162, 200, 250, 0.35), 0 4px 14px -4px rgba(0, 0, 0, 0.6)
- Active Nav Offset (`--shadow-nav-active`): 3px 3px 0 #60a5fa
- Brutalist Pop Offset (`--shadow-pop`): 4px 4px 0 var(--text-primary)
- Feedback Card Offset (`--shadow-feedback`): 5px 5px 0 #091a24
- Hover Pop Offset (`--shadow-hover-pop`): 3px 3px 0 var(--text-primary)
- (+2 more)
Don't:
- Don't add blurred neon SaaS glow orbs or viewport-wide `backdrop-filter: blur(...)` sheets; keep canvases stark (`#090909` / `#ffffff`).
- Don't replace cool steel-blue borders (`#536477` / `#aab6c5`) with flat neutral grays (`#27272a`, `#333333`, `#e5e7eb`).
- Don't soften `.stem-box`, `.seg`, `.kbd-cap`, `.btn-rect`, or `.btn-pop` corners with rounded radii — keep those sharp at `0px`.
- Don't drop CSS `font-size` below `11px` or use translucent alpha badge fills that lose contrast over hovered or selected rows.
- Don't put decorative status dots on plain utility buttons (`Reload`, `Refresh`) or `✓` checkmarks on grading action triggers.
- Don't scatter `#ffe066` Pop Yellow or `Jersey 10` pixel typography across dense tables; reserve `#ffe066` for one focal action per view.
- Don't let multi-word pill badges use unbreakable `white-space: nowrap` inside narrow mobile cards (`<= 640px`).
- Don't animate routine clicks slower than `240ms` — interactions must feel crisp and mechanical.
Components (16): Buttons (`controls.css`), Segmented Switcher (`.seg`), Batch Selection Checkboxes, Inline Tooltip (`InfoTip`), Tactile Panels, Revision Grading Affordances, Nav Pill (Active), Brutalist Pop Button, Utility Rectangular CTA, Steel-Blue Input Field, Surface Card, Option Row (Selected), Feedback Callout Square, Metadata Chip Pill (+2 more in DESIGN.md)
Map: src/styles/
Full: .impeccable/design-full.md (read a section when you need its detail)

