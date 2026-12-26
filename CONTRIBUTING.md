# Contributing to GATE Command Center

Thanks for helping improve **GATE Command Center**!

## Workflow

1. **Fork** the repository on GitHub and clone your fork.
2. **Create a branch** for your change:
   ```bash
   git checkout -b feat/short-description
   ```
3. **Install dependencies & run in dev mode:**
   ```bash
   npm install
   npm run dev
   ```
4. **Verify before committing:**
   ```bash
   npm run check
   npm run build
   npm run verify:ui
   npm run check:server # optional: confirms detached :3001 matches HEAD
   ```
   Enabling the repo's pre-commit hook runs `npm run check` automatically:
   ```bash
   git config core.hooksPath .githooks
   ```
5. **Open a Pull Request** using the PR template and link any related issue.

## Key Conventions

- Read `DESIGN.md` when adding or restyling UI; read `.impeccable/design.json` only when picking tokens or adding a new surface/component.
- Read `CODING_STANDARDS.md` for judgement-call review rules.
- Edit `extension/gategrind-api-core.js` only — regenerate `extension/content/gategrind-api-core.js`, `extension/content/gategrind-tracker.js`, and `extension/gcc-gategrind-autosync.user.js` with `npm run build:extension`.
- Never commit `server/.env`, `server/data/db.json`, or personal backups.
