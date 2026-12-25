# Coding Standards

Judgement calls enforced during review. Mechanical checks live in `npm run check` (`typecheck`, `tests/standards.test.ts`, `check:extension`) and `.githooks/pre-commit`.

- **Uninterrupted subject switching:** Keep subject switching in Curriculum & DPPs instant without unsolicited confirmation dialogs.
- **Manual curriculum management:** Keep Batch/Khazana labels editable in Curriculum & DPPs; curriculum updates stay manual/imported rather than automated scraping.
- **Interactive grilling:** When running `/grill-me`, label recommended defaults clearly as proposals awaiting the user's choice rather than pre-accepted decisions.
