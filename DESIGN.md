# Design System: GATE Command Center (GateGrind Theme)

<!-- impeccable:design-map -->
Colors: primary: ink-heading #ffffff; secondary: surface-line #536477; tertiary: pop-yellow #ffe066; neutral: canvas #090909; primary: steel-action #21569f; primary: blue-action-line #a2c8fa (+27 more in the sidecar)
North Star: "The Engineer's Workbench"
Rules:
- The Steel-Blue Hairline Rule. Every card border, input stroke, and control surface derives from cool slate blues (`#536477`–`#9ac5ff` dark, `#aab6c5`–`#235a94` light) — never muddy warm grays or generic `#333333`/`#e5e7eb` dividers.
- The Stark Canvas Rule. Page backgrounds stay pure obsidian (`#090909`) in dark mode and pure white (`#ffffff`) in light mode.
- The Pop-With-Purpose Rule. Reserve `#ffe066` Pop Yellow, `#e5675f` Coral Ring, and `#c4f5c8` Mint for one clear focal signal per view (primary action, active toggle, or discovery prompt).
- The Monospace Everywhere Rule. Keep `JetBrains Mono` as the default font for all UI chrome, data tables, buttons, and uppercase titles.
- (+1 more)
Elevation:
- Ambient Surface (`--surface-shadow`): 0 12px 34px -16px #000000b3
- Liquid Glass Bevel (`.home-glass-button--smoke`): inset 0 1px 2px #ffffffcc, inset 0 -1px 3px #49618533, 0 5px 16px #00000044
- Active Nav Offset (`.nav-pill-active`): 3px 3px 0 #60a5fa
- Brutalist Pop Offset (`.btn-pop`): 4px 4px 0 #ffffff
- Feedback Card Offset (`.paper-feedback`): 5px 5px 0 #091a24
- Hover Pop Offset (`.gt-btn:hover`): 3px 3px 0 #ffffff
- (+6 more)
Don't:
- Don't add blurred neon purple/indigo SaaS background orbs or `backdrop-filter: blur(20px)` glass sheets across the entire viewport; keep canvases stark (`#090909` / `#ffffff`).
- Don't replace cool steel-blue borders (`#536477` / `#aab6c5`) with flat neutral grays (`#27272a`, `#333333`, `#e5e7eb`).
- Don't soften question stem boxes, segmented toggles, or `.btn-pop` CTAs with `16px` rounded corners — keep those sharp at `0px`.
- Don't scatter `#ffe066` Pop Yellow or `Jersey 10` pixel typography across dense data tables or every card; keep each purposeful and high-impact.
- Don't overload tilted sticky notes inside tight tabular rows where horizontal alignment matters; reserve sticky notes for hub/launcher/mock/sprint pinboards.
- Don't animate transitions slower than `260ms` on everyday clicks — interactions must feel instantaneous and mechanical.
Components (13): Inline Tooltip (`InfoTip`), Surface Card (`.site-surface`), Motion Grammar, Nav Pill (Active), Brutalist Pop Button, Utility Rectangular CTA, Steel-Blue Input Field, Surface Card, Option Row (Selected), Feedback Callout Square, Metadata Chip Pill, Cutting-Mat Blueprint Panel, Inline Tooltip (InfoTip)
Full: .impeccable/design-full.md (read a section when you need its detail)
