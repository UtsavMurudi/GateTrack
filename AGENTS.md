## Repo conventions

- **Design system:** Read `DESIGN.md` when adding or restyling UI; read `.impeccable/design.json` only when picking tokens or adding a new surface/component.
- **Shared helpers:** Reuse `src/utils/{format,gategrind,stopwatch,theme}.ts` and `server/services/{dateUtils,fsUtils,validation}.ts` before adding date, timer, file-write, confidence, list-matching, or `localStorage` helpers.
- **Live server & data safety:** Port `3001` runs detached via `scripts/launch-hidden.vbs` → `scripts/run-server-hidden.ps1` (shell child processes die on exit); logs live in `server/data/{server.err,autostart,sync-local}.log`. Leave `server/data/db.json` untouched in tests/verifiers; isolate with `GCC_DATA_DIR` / `GCC_DIST_DIR` (see `npm run verify:ui`).
- **GATE Resources read-only rule:** Never create, edit, overwrite, rename, move, or delete any file or folder inside `GATE_RESOURCES_DIR` (currently `E:\GATE Utsav`), nor write temp files, caches, or manifests into it. Only read-only operations (`readdir`, `stat`, `readFile`/`createReadStream`) are allowed; GateTrack index manifests live exclusively in `server/data/` (isolated via `GCC_DATA_DIR` in tests).
- **Two-folder setup & auto-sync:** Keep `PW Timetable` clean on `main` (live `:3001` app + `server/data/db.json` + `server/.env`, auto-synced by `scripts/sync-local.ps1` / `GateTrack Auto-Sync` scheduled task). Do feature/fix branch work in the sibling `GateTrack-Dev` worktree. Run `npm run sync:local` to sync/rebuild/restart manually.
- **Stale-build check:** After rebuilding `dist-server/`, restart the detached server and run `npm run check:server` (verifies `/api/health` matches `HEAD`).
- **Verification gate:** `.githooks/pre-commit` runs `npm run check` automatically, so skip re-running it manually right before committing. Run `npm run build` separately to verify `dist/` and `dist-server/`.
- **Review rules:** Read `CODING_STANDARDS.md` during review.
- **Release notes & screenshots:** When curating a new GitHub Release, capture Demo Workspace screenshots (isolated via `GCC_DATA_DIR`, never personal `server/data/db.json`) for new or updated visual features, upload them as release assets (`gh release upload <tag> <files> --clobber`), and embed them in the release notes wherever available.
- **Portable release SHA-256 integrity:** `scripts/apply-update.mjs` fails closed unless the portable zip asset carries a valid `sha256:<64-hex>` digest. Every release must publish the companion `.sha256` file and pass the post-publish digest check in `.github/workflows/release.yml` (never weaken `verifyFileSha256` to accept missing digests).
- **PowerShell 5.1 shell:** Use `;` instead of `&&`/`||`, use `git ls-files` to list source files without hitting runtime backups, and pipe `Get-ChildItem -Recurse -File` into `Select-String` instead of `"src\**\*"`.

## Git workflow

1. **Branch from fresh `origin/main`:** Run `git status` and `git fetch origin`, then create a descriptive branch (`feat/<name>`, `fix/<name>`, or `chore/<name>`) from `origin/main`.
2. **Atomic commits & backups:** Commit each working milestone with a Conventional Commit message (`feat:`, `fix:`, `refactor:`, `chore:`) and push your branch to `origin`.
3. **Sanity checks:** Review `git status` and `git diff` before staging so secrets, `.env`, build artifacts, and unrelated files stay out.
4. **Hard safety rails:** Keep `main` protected—never run destructive Git commands (`git push --force`, `git reset --hard`, `git clean -fd`, branch deletion) or merge into `main` yourself. Open PRs with `gh pr create` using a real summary, evidence, and merge danger (not the blank template) for user review.
