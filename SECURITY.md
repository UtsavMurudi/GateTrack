# Security Policy

## Local-First Threat Model

GATE Command Center runs locally on `127.0.0.1:3001` with a strict CORS and Private Network Access allowlist:

- Personal study data (`server/data/db.json`), backups (`server/data/backups/`), and your TickTick token (`server/.env`) stay on your machine and are excluded by `.gitignore`.
- The optional GATE Grind browser extension, userscript, and bookmarklet call the site's authenticated API inside your active tab and POST only normalized progress data — session tokens never leave the site's `localStorage`.

## Reporting a Vulnerability

Please **do not** open a public issue for security vulnerabilities. Use **GitHub Private Vulnerability Reporting** under the **Security** tab of this repository to report:

- CORS / origin-allowlist bypasses
- Local file read/write or path traversal issues
- XSS, formula injection, or credential leakage
- Unexpected network requests outside localhost / configured integrations

Include reproduction steps and affected file paths if possible.
