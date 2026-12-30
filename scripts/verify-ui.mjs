#!/usr/bin/env node
/**
 * Reusable zero-dependency UI smoke verifier for GATE Command Center.
 *
 * Boots an isolated server on an ephemeral port against a temporary copy of
 * server/data/db.json (never touches live :3001 or user data), checks
 * /api/health and /api/bootstrap, and — when Chrome/Edge is present — drives
 * headless CDP over Node's built-in WebSocket to verify rendered views have
 * zero console errors and zero horizontal overflow.
 *
 * Usage:
 *   node scripts/verify-ui.mjs            # API + headless browser smoke (if browser found)
 *   node scripts/verify-ui.mjs --api-only # API smoke only
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const API_ONLY = process.argv.includes('--api-only');
const NAV_KEYS = ['dashboard', 'curriculum', 'timetable', 'pyq', 'revision', 'reports', 'ticktick', 'settings'];

function findBrowser() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  return candidates.find((p) => fs.existsSync(p)) ?? null;
}

async function waitForJson(url, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return await res.json();
    } catch {
      // Retry until ready
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

function connectCdp(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let nextId = 1;
    const pending = new Map();
    const errors = [];

    ws.addEventListener('open', () => {
      resolve({
        errors,
        send(method, params = {}) {
          const id = nextId++;
          return new Promise((res, rej) => {
            pending.set(id, { res, rej });
            ws.send(JSON.stringify({ id, method, params }));
          });
        },
        close() {
          ws.close();
        },
      });
    });

    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(String(event.data));
      if (msg.id && pending.has(msg.id)) {
        const { res, rej } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message || JSON.stringify(msg.error)));
        else res(msg.result);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        errors.push(`exception: ${msg.params?.exceptionDetails?.text || 'unknown'}`);
      } else if (msg.method === 'Log.entryAdded' && msg.params?.entry?.level === 'error') {
        errors.push(`console: ${msg.params.entry.text}`);
      } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
        const text = (msg.params.args || [])
          .map((arg) => arg?.value ?? arg?.description ?? '')
          .filter(Boolean)
          .join(' ');
        errors.push(`console.error: ${text || 'unknown'}`);
      }
    });

    ws.addEventListener('error', (err) => reject(err));
  });
}

async function main() {
  const distIndex = path.join(ROOT, 'dist', 'index.html');
  assert.ok(fs.existsSync(distIndex), 'dist/index.html missing — run npm run build first.');

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gcc-verify-ui-'));
  const tempDataDir = path.join(tempDir, 'server', 'data');
  fs.mkdirSync(tempDataDir, { recursive: true });
  const tempEnvFile = path.join(tempDir, '.env');
  fs.writeFileSync(tempEnvFile, '', 'utf8');
  const liveDb = path.join(ROOT, 'server', 'data', 'db.json');
  const seededFromLive = fs.existsSync(liveDb);
  if (seededFromLive) {
    fs.copyFileSync(liveDb, path.join(tempDataDir, 'db.json'));
  }

  let serverProc = null;
  let browserProc = null;
  try {
    const port = 4300 + Math.floor(Math.random() * 600);
    const serverEntry = fs.existsSync(path.join(ROOT, 'dist-server', 'index.js'))
      ? [path.join(ROOT, 'dist-server', 'index.js')]
      : ['--import', 'tsx', path.join(ROOT, 'server', 'index.ts')];

    serverProc = spawn(process.execPath, serverEntry, {
      cwd: ROOT,
      env: {
        ...process.env,
        HOST: '127.0.0.1',
        PORT: String(port),
        NODE_ENV: 'production',
        GCC_DATA_DIR: tempDataDir,
        GCC_ENV_FILE: tempEnvFile,
        GCC_DIST_DIR: path.join(ROOT, 'dist'),
        PYQ_AUTO_INDEX: 'false',
      },
      stdio: 'ignore',
    });

    const baseUrl = `http://127.0.0.1:${port}`;
    const health = await waitForJson(`${baseUrl}/api/health`);
    assert.equal(serverProc.exitCode, null, 'Spawned server exited unexpectedly before passing healthcheck');
    assert.equal(health.ok, true, 'health.ok should be true');
    assert.equal(health.service, 'gate-command-center', 'health.service should be gate-command-center');
    assert.ok(health.startedAt, 'health.startedAt missing');

    if (!seededFromLive) {
      const seedRes = await fetch(`${baseUrl}/api/sync/demo/load`, { method: 'POST' });
      assert.equal(seedRes.ok, true, `Failed to seed demo workspace: HTTP ${seedRes.status}`);
    }

    const boot = await waitForJson(`${baseUrl}/api/bootstrap`);
    assert.ok(Array.isArray(boot.subjects), 'bootstrap.subjects should be array');

    console.log(`API smoke PASS on ${baseUrl} (subjects=${boot.subjects.length}, gitSha=${health.gitSha ?? 'n/a'})`);

    if (API_ONLY) return;

    const browserPath = findBrowser();
    if (!browserPath) {
      console.log('No Chrome/Edge binary found; skipping headless UI checks.');
      return;
    }

    const cdpPort = 9300 + Math.floor(Math.random() * 500);
    const profileDir = path.join(tempDir, 'cdp-profile');
    browserProc = spawn(
      browserPath,
      [
        '--headless=new',
        ...(process.platform === 'linux' ? ['--no-sandbox'] : []),
        `--remote-debugging-port=${cdpPort}`,
        `--user-data-dir=${profileDir}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-gpu',
        '--window-size=1440,900',
        'about:blank',
      ],
      { stdio: 'ignore' },
    );

    const targets = await waitForJson(`http://127.0.0.1:${cdpPort}/json/list`);
    const pageTarget = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
    assert.ok(pageTarget, 'No CDP page target found.');

    const cdp = await connectCdp(pageTarget.webSocketDebuggerUrl);
    try {
      await cdp.send('Runtime.enable');
      await cdp.send('Log.enable');
      await cdp.send('Page.enable');
      await cdp.send('Page.navigate', { url: `${baseUrl}/` });
      // Wait for React root to mount and bootstrap fetch to settle (up to 10s)
      const waitMount = await cdp.send('Runtime.evaluate', {
        returnByValue: true,
        awaitPromise: true,
        expression: `(async () => {
          const deadline = Date.now() + 10000;
          while (Date.now() < deadline) {
            if (document.body && document.body.innerText.trim().length > 0) return { ok: true, href: location.href, len: document.body.innerText.trim().length };
            await new Promise(r => setTimeout(r, 150));
          }
          return { ok: false, href: location.href, len: document.body ? document.body.innerText.trim().length : -1, html: document.body ? document.body.innerHTML.slice(0, 300) : '' };
        })()`,
      });
      if (!waitMount.result.value.ok) {
        console.error('Mount failed:', waitMount.result.value, 'CDP errors:', cdp.errors);
      }

      const viewports = [
        { name: 'desktop', width: 1440, height: 900, mobile: false },
        { name: 'mobile', width: 390, height: 844, mobile: true },
      ];
      for (const vp of viewports) {
        await cdp.send('Emulation.setDeviceMetricsOverride', {
          width: vp.width,
          height: vp.height,
          deviceScaleFactor: 1,
          mobile: vp.mobile,
        });
        await cdp.send('Page.navigate', { url: `${baseUrl}/` });
        const ready = await cdp.send('Runtime.evaluate', {
          returnByValue: true,
          awaitPromise: true,
          expression: `(async () => {
            const deadline = Date.now() + 10000;
            while (Date.now() < deadline) {
              if (document.body && document.body.innerText.trim().length > 0 && document.querySelector('nav button[data-nav-key]')) return { ok: true };
              await new Promise(r => setTimeout(r, 150));
            }
            return { ok: false };
          })()`,
        });
        assert.equal(ready.result.value.ok, true, `Timed out waiting for nav mount on ${vp.name}`);

        for (const navKey of NAV_KEYS) {
          const res = await cdp.send('Runtime.evaluate', {
            returnByValue: true,
            awaitPromise: true,
            expression: `(async () => {
              const key = ${JSON.stringify(navKey)};
              let btn = document.querySelector('nav button[data-nav-key=' + key + ']');
              if (!btn && key === 'ticktick') {
                const reportsBtn = document.querySelector('nav button[data-nav-key="reports"]');
                if (reportsBtn) reportsBtn.click();
                await new Promise(r => setTimeout(r, 150));
                btn = [...document.querySelectorAll('[aria-label="Reports data source"] button')]
                  .find((el) => /ticktick/i.test(el.textContent || ''));
              }
              if (btn) btn.click();
              await new Promise(r => setTimeout(r, 250));
              return {
                clicked: Boolean(btn),
                overflow: document.documentElement.scrollWidth - window.innerWidth,
                textLen: document.body.innerText.trim().length,
              };
            })()`,
          });
          const val = res.result.value;
          assert.equal(val.clicked, true, `Nav button not found for ${navKey} (${vp.name})`);
          assert.ok(val.textLen > 0, `Empty body on ${navKey} (${vp.name})`);
          assert.ok(val.overflow <= 2, `Horizontal overflow (${val.overflow}px) on ${navKey} (${vp.name})`);
          console.log(`  [${vp.name}] view ${navKey}: clicked=${val.clicked} overflow=${val.overflow}px`);
        }
      }

      assert.equal(cdp.errors.length, 0, `Browser errors:\n${cdp.errors.join('\n')}`);
      console.log('UI smoke PASS (zero errors, zero overflow on desktop + mobile).');
    } finally {
      cdp.close();
    }
  } finally {
    if (browserProc) browserProc.kill();
    if (serverProc) serverProc.kill();
    await new Promise((r) => setTimeout(r, 200));
    fs.rmSync(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

main().catch((err) => {
  console.error('verify-ui FAILED:', err);
  process.exit(1);
});
