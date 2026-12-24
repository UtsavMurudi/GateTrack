# Coding Standards

Judgement calls enforced during review. Mechanical checks live in `npm run check` and `.githooks/pre-commit`.

- **Theme scope:** Dark-first GateGrind theme only. Do not reintroduce removed `industrial-hardware` or `ambient-calm` theme names, tokens, or files.
- **TickTick copy:** Focus tracking is Stopwatch-only (`type=1`). Do not add Pomodoro or `type=0` toggles/labels to UI copy.
- **Uninterrupted subject switching:** Do not add unsolicited confirmation dialogs when switching subjects in Curriculum & DPPs.
- **Manual curriculum management:** Batch/Khazana labels stay editable in Curriculum & DPPs, but do not re-add automated `pw.live` scraping/Playwright launchers.
- **Interactive grilling:** When running `/grill-me`, label recommended defaults clearly as proposals awaiting the user's choice rather than pre-accepted decisions.
