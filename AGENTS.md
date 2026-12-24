## Repo conventions

- **Design system:** Read `DESIGN.md` and `.impeccable/design.json` before styling or adding UI components.
- **Generated extension files:** Edit `extension/gategrind-api-core.js` only; run `npm run build:extension` to regenerate `extension/content/gategrind-api-core.js` and `extension/gcc-gategrind-autosync.user.js`. Verify with `npm run check:extension`.
- **Live server & data safety:** Port `3001` runs detached via `scripts/launch-hidden.vbs` → `scripts/run-server-hidden.ps1` (shell child processes die on exit). Never mutate `server/data/db.json` directly in tests/verifiers; run `node scripts/verify-ui.mjs` to test against an isolated temp copy.
- **Stale-build check:** After rebuilding `dist-server/`, restart the detached server and verify `/api/health` reports the updated `distServerMtime` / `gitSha`.
- **Verification gate:** Run `npm run check` (`typecheck` + `test` + `check:extension`); pre-commit hook runs it automatically.
- **Review rules:** Read `CODING_STANDARDS.md` during review.
- **PowerShell 5.1 shell:** Avoid `&&`/`||` chaining and `Select-String -Path "src\**\*"` (fails on directories); pipe `Get-ChildItem -Recurse -File` into `Select-String`.
