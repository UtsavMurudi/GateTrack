# GATE Command Center — Zen Browser Extension & Permanent Bookmarklets

Read-only companion tools for **Zen Browser** (Firefox/Gecko 120+) to sync visible study data from **`pw.live`** and authenticated API progress from **`thegategrind.online`** into your local GATE Command Center (`http://127.0.0.1:3001`).

> **Privacy & Safety**: Neither the extension nor the bookmarklets read passwords, OTPs, cookies, emails, or user profiles, and tokens are never persisted or sent to `http://127.0.0.1:3001`. For GATE Grind, the extractor uses the session token already in that tab's site localStorage to call the site's own authenticated `/api/*` endpoints, then sends only normalized progress data to localhost (or your clipboard / a local JSON download when offline). They never click buttons or modify site state.

---

## Option A — Permanent Userscript (Recommended for Zen Browser)

Survives every Zen Browser restart with zero AMO signing or `about:config` changes:

1. Install **Violentmonkey** (or Tampermonkey) once from Firefox Add-ons.
2. With the local server running, open:
   ```text
   http://127.0.0.1:3001/api/sync/userscript/gategrind.user.js
   ```
   *(or import `extension/gcc-gategrind-autosync.user.js` directly into Violentmonkey/Tampermonkey).*
3. In **GATE Command Center → Settings → Zen Browser Sync Tools**, enable **Auto-apply GATE Grind API snapshots** for hands-off updates whenever you open or return to a signed-in `thegategrind.online` tab (5-minute throttle, uses `GM_xmlhttpRequest`, token never leaves the tab).
4. Regenerate anytime after updating the core with `npm run build:extension`.

---

## Option B — Temporary Add-on (Dev / One-Off)

1. Open a new tab in **Zen Browser** and go to:
   ```text
   about:debugging
   ```
2. Click **This Firefox** in the left sidebar.
3. Click **Load Temporary Add-on…**.
4. Select:
   ```text
   extension/manifest.json
   ```
5. Refresh any already-open `pw.live` or `thegategrind.online` tab once so the content script attaches.
6. Pin the **GATE Command Center Sync** toolbar icon if desired.

### Using the Extension
1. Navigate to your subject/chapter page on `pw.live` (expand chapter accordions you want scanned) **or** your progress/PYQ page on `thegategrind.online`.
2. Click the extension icon:
   - The health pill checks `http://127.0.0.1:3001/api/health` (`ONLINE` olive / `OFFLINE` amber).
   - Click **Extract & Send to Preview**.
3. If your local server is reachable, extracted JSON is posted to:
   - `POST /api/sync/preview/pw`
   - `POST /api/sync/preview/gategrind`
   Nothing is applied until you review & confirm in the **Sync Preview** diff modal.
4. If the server is stopped or blocked by CSP/mixed-content:
   - JSON is **automatically copied to your clipboard**.
   - Click **Download JSON** as an additional backup.
   - Paste or import the JSON in the app's **Sync Preview** modal.

> *Note*: Zen Browser/Firefox automatically unloads **temporary** add-ons on browser restart. For permanent one-click syncing without reloading after every restart, install the Bookmarklets below.

---

## Option C — Permanent One-Click Bookmarklets (Recommended for PW / Manual Sync)

Bookmarklets stay permanently in your Zen Browser bookmarks toolbar and survive every restart without signing or AMO review.

1. Open **GATE Command Center → Settings → Zen Browser Sync Tools**.
2. Drag the **GCC Sync · Physics Wallah** and **GCC Sync · GATE Grind** buttons directly onto your Zen Browser **Bookmarks Toolbar**
   *(or right-click the toolbar → **Add Bookmark…**, name it, and paste the `javascript:` URL from `extension/bookmarklets.js` → `PW_BOOKMARKLET_URL` / `GATEGRIND_BOOKMARKLET_URL`)*.
3. While logged into `pw.live` or `thegategrind.online`, click the matching bookmarklet:
   - A small dark-glass toast appears in the bottom-right corner.
   - It attempts to `POST` directly to `http://127.0.0.1:3001/api/sync/preview/{pw|gategrind}`.
   - If the site's CSP or HTTPS→HTTP mixed-content policy blocks `fetch`, it **automatically copies the JSON to your clipboard** and shows **Copy JSON** + **Download** buttons right on the toast.

---

## Files in This Folder

| File | Purpose |
| :--- | :--- |
| `manifest.json` | MV3 manifest with `browser_specific_settings.gecko.id` (`gate-command-center@local.zen`, min `120.0`) and minimal permissions (`activeTab`, `clipboardWrite`). |
| `popup.html` / `popup.js` | GateGrind popup UI using `browser.*` with `chrome.*` fallback, health check, extractor trigger, POST preview, and auto clipboard/download fallback. |
| `content/pw-extractor.js` | Multi-strategy semantic extractor for `pw.live` headings, chapters, lecture titles, durations (`1h 35m`, `95m`, `01:35:00`, `45:20`), DPPs, and notes links. |
| `gategrind-api-core.js` / `content/gategrind-api-core.js` | Shared authenticated API extractor core for `thegategrind.online`. Calls the site's same-origin `/api/*` endpoints, normalizes syllabus/question totals, aptitude, saved lists, and test history, and excludes all credentials. Generated content-script copy is built with `npm run build:extension`. |
| `gcc-gategrind-autosync.user.js` | Auto-generated Violentmonkey/Tampermonkey userscript embedding `gateGrindApiCore` with 5-min auto-sync and `GM_xmlhttpRequest` (built with `npm run build:extension`). |
| `content/gategrind-tracker.js` | Extension message bridge that invokes the shared GATE Grind API core and runs 5-min throttled auto-sync on visible tab load/refocus. |
| `bookmarklets.js` | ES module exporting permanent minified `javascript:` bookmarklet URLs (`PW_BOOKMARKLET_URL`, `GATEGRIND_BOOKMARKLET_URL`, `BOOKMARKLETS`). |
