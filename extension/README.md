# GATE Command Center — Zen Browser Extension, Userscript & Bookmarklet

Read-only companion tools for **Zen Browser** (Firefox/Gecko 120+) to sync authenticated API progress from **`thegategrind.online`** into your local GATE Command Center (`http://127.0.0.1:3001`).

> **Privacy & Safety**: Neither the extension, userscript, nor bookmarklet read passwords, OTPs, cookies, emails, or user profiles, and tokens are never persisted or sent to `http://127.0.0.1:3001`. The extractor uses the session token already in that tab's site localStorage to call the site's own authenticated `/api/*` endpoints, then sends only normalized progress data to localhost (or your clipboard / a local JSON download when offline).

---

## Option A — Permanent Userscript (Recommended for Zen Browser)

Survives every Zen Browser restart with zero AMO signing or `about:config` changes:

1. Install **Violentmonkey** (or Tampermonkey) once from Firefox Add-ons.
2. With the local server running, open:
   ```text
   http://127.0.0.1:3001/api/sync/userscript/gategrind.user.js
   ```
   *(or import `extension/gcc-gategrind-autosync.user.js` directly).*
3. In **GATE Command Center → Settings**, enable **Auto-apply GATE Grind API snapshots** for hands-off updates whenever you open or return to a signed-in `thegategrind.online` tab (5-minute throttle, uses `GM_xmlhttpRequest`, token never leaves the tab).
4. Regenerate anytime after updating the core with `npm run build:extension` (verify with `npm run check:extension`).

---

## Option B — Temporary Add-on (Dev / One-Off)

1. Open `about:debugging` in Zen Browser → **This Firefox** → **Load Temporary Add-on…**.
2. Select `extension/manifest.json`.
3. Refresh any open `thegategrind.online` tab once so the content script attaches.
4. Click the extension icon and press **Extract & Send to Preview** (posts to `POST /api/sync/preview/gategrind`, with automatic clipboard + download fallback when offline).

---

## Option C — Permanent Bookmarklet

Exported as `GATEGRIND_BOOKMARKLET_URL` from `extension/bookmarklets.js` and surfaced in the **GATE Grind Sync** modal. Drag it to your bookmarks toolbar and click while signed into `thegategrind.online`.

---

## Files in This Folder

| File | Purpose |
| :--- | :--- |
| `manifest.json` | MV3 manifest (`gate-command-center@local.zen`, min `120.0`, `activeTab`, `clipboardWrite`). |
| `popup.html` / `popup.js` | Popup UI using `browser.*` with `chrome.*` fallback, health check, extractor trigger, and clipboard/download fallback. |
| `gategrind-api-core.js` | Source of truth for the authenticated GATE Grind API extractor core. |
| `content/gategrind-api-core.js` | **Auto-generated** classic content script copy (`npm run build:extension`). Do not edit by hand. |
| `gcc-gategrind-autosync.user.js` | **Auto-generated** Violentmonkey/Tampermonkey userscript (`npm run build:extension`). Do not edit by hand. |
| `content/gategrind-tracker.js` | **Auto-generated** extension message bridge + 5-min throttled auto-sync on visible tab load/refocus (`npm run build:extension`). Do not edit by hand. |
| `bookmarklets.js` | ES module exporting `GATEGRIND_BOOKMARKLET_URL`. |
