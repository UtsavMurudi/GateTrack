## Repo conventions

- **Design system:** Read `DESIGN.md` and `.impeccable/design.json` before styling or adding UI components.
- **Generated extension files:** Edit `extension/gategrind-api-core.js` only; run `npm run build:extension` to regenerate `extension/content/gategrind-api-core.js` and `extension/gcc-gategrind-autosync.user.js`. Verify with `npm run check:extension`.
- **Live server & data safety:** Port `3001` runs detached via `scripts/launch-hidden.vbs` → `scripts/run-server-hidden.ps1` (shell child processes die on exit). Never mutate `server/data/db.json` directly in tests/verifiers; run `node scripts/verify-ui.mjs` to test against an isolated temp copy.
- **Stale-build check:** After rebuilding `dist-server/`, restart the detached server and verify `/api/health` reports the updated `distServerMtime` / `gitSha`.
- **Verification gate:** Run `npm run check` (`typecheck` + `test` + `check:extension`); pre-commit hook runs it automatically.
- **Review rules:** Read `CODING_STANDARDS.md` during review.
- **PowerShell 5.1 shell:** Avoid `&&`/`||` chaining and `Select-String -Path "src\**\*"` (fails on directories); pipe `Get-ChildItem -Recurse -File` into `Select-String`.

Follow strict Git and GitHub version control practices throughout this task:

1. **Branching:** Never edit or commit directly to `main`. Before changing any code, check `git status`, pull the latest `main`, and create a descriptive feature branch (e.g., `feat/<short-name>` or `fix/<short-name>`).
2. **Checkpoint Commits:** Make small, atomic commits after every logical, working milestone—and always commit a clean working state before attempting any risky refactor. Use clear Conventional Commit messages (e.g., `feat:`, `fix:`, `refactor:`).
3. **Remote Backups:** Push your branch to `origin` after every commit so work is continuously backed up on GitHub.
4. **Sanity Checks:** Run `git status` and review `git diff` before staging. Never commit secrets, `.env` files, build artifacts, or unrelated changes. Run existing tests/linters before committing whenever possible.
5. **Hard Safety Rails:**
   - NEVER run destructive Git commands (`git push --force`, `git reset --hard`, `git clean -fd`, or deleting branches) without my explicit permission.
   - NEVER merge into `main` yourself. When the task is complete, push the final commit (or open a Pull Request) and wait for my review.
