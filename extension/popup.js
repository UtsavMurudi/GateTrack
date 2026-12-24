/**
 * GATE Command Center — Extension Popup Controller (Zen Browser / Firefox + Chromium fallback)
 *
 * Uses `browser.*` Promises when available, with a safe `chrome.*` callback wrapper fallback.
 * - Checks http://127.0.0.1:3001/api/health
 * - Triggers the active-tab semantic extractor (pw.live or thegategrind.online)
 * - POSTs extracted JSON to /api/sync/preview/pw or /api/sync/preview/gategrind
 * - Automatically copies JSON to clipboard and highlights Download JSON fallback if localhost
 *   is unreachable, offline, or blocked by CSP/mixed-content.
 */
(function () {
  'use strict';

  const API_BASE = 'http://127.0.0.1:3001';
  const HEALTH_URL = `${API_BASE}/api/health`;
  const hasBrowserPromiseApi = Boolean(globalThis.browser && globalThis.browser.tabs);
  const ext = globalThis.browser || globalThis.chrome;

  const state = {
    serverOnline: false,
    activeTab: null,
    mode: null, // 'pw' | 'gategrind' | null
    lastPayload: null,
    busy: false,
  };

  const els = {
    healthBtn: document.getElementById('healthBtn'),
    healthDot: document.getElementById('healthDot'),
    healthText: document.getElementById('healthText'),
    siteBadge: document.getElementById('siteBadge'),
    endpointText: document.getElementById('endpointText'),
    statsGrid: document.getElementById('statsGrid'),
    stat1Num: document.getElementById('stat1Num'),
    stat1Name: document.getElementById('stat1Name'),
    stat2Num: document.getElementById('stat2Num'),
    stat2Name: document.getElementById('stat2Name'),
    stat3Num: document.getElementById('stat3Num'),
    stat3Name: document.getElementById('stat3Name'),
    statusBox: document.getElementById('statusBox'),
    statusDot: document.getElementById('statusDot'),
    statusText: document.getElementById('statusText'),
    extractBtn: document.getElementById('extractBtn'),
    extractBtnLabel: document.getElementById('extractBtnLabel'),
    copyBtn: document.getElementById('copyBtn'),
    downloadBtn: document.getElementById('downloadBtn'),
    openAppBtn: document.getElementById('openAppBtn'),
  };

  function queryActiveTab() {
    if (!ext || !ext.tabs || !ext.tabs.query) {
      return Promise.reject(new Error('Extension tabs API unavailable.'));
    }
    if (hasBrowserPromiseApi) {
      return ext.tabs.query({ active: true, currentWindow: true }).then((tabs) => tabs[0] || null);
    }
    return new Promise((resolve, reject) => {
      ext.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        const err = ext.runtime && ext.runtime.lastError;
        if (err) reject(new Error(err.message));
        else resolve((tabs && tabs[0]) || null);
      });
    });
  }

  function sendTabMessage(tabId, message) {
    if (!ext || !ext.tabs || !ext.tabs.sendMessage) {
      return Promise.reject(new Error('Extension messaging API unavailable.'));
    }
    if (hasBrowserPromiseApi) {
      return ext.tabs.sendMessage(tabId, message);
    }
    return new Promise((resolve, reject) => {
      ext.tabs.sendMessage(tabId, message, (response) => {
        const err = ext.runtime && ext.runtime.lastError;
        if (err) reject(new Error(err.message));
        else resolve(response);
      });
    });
  }

  function openTab(url) {
    if (ext && ext.tabs && ext.tabs.create) {
      ext.tabs.create({ url });
    } else {
      globalThis.open(url, '_blank', 'noopener');
    }
  }

  function setStatus(kind, dotColor, message) {
    els.statusBox.className = `status-box mono${kind ? ' ' + kind : ''}`;
    els.statusDot.className = `dot dot-${dotColor}`;
    els.statusText.textContent = message;
  }

  function setHealthUi(online, detail) {
    state.serverOnline = online;
    els.healthDot.className = `dot ${online ? 'dot-olive' : 'dot-amber'}`;
    els.healthText.textContent = online ? 'ONLINE' : 'OFFLINE';
    els.healthBtn.title = detail || (online ? 'Local server reachable' : 'Local server unreachable — clipboard fallback active');
  }

  async function checkHealth() {
    els.healthDot.className = 'dot dot-cobalt';
    els.healthText.textContent = 'CHECK';
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    try {
      const res = await fetch(HEALTH_URL, {
        method: 'GET',
        cache: 'no-store',
        signal: controller.signal,
      });
      if (res.ok) {
        setHealthUi(true, `Connected to ${API_BASE}`);
        return true;
      }
      setHealthUi(false, `Server responded HTTP ${res.status}`);
      return false;
    } catch (_) {
      setHealthUi(false, `${API_BASE} unreachable — JSON will copy to clipboard automatically`);
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  function detectModeFromUrl(rawUrl) {
    if (!rawUrl) return { mode: null, label: 'No tab URL' };
    try {
      const parsed = new URL(rawUrl);
      const host = parsed.hostname.toLowerCase();
      if (host === 'pw.live' || host.endsWith('.pw.live')) {
        return { mode: 'pw', label: 'pw.live' };
      }
      if (host === 'thegategrind.online' || host.endsWith('.thegategrind.online')) {
        return { mode: 'gategrind', label: 'thegategrind.online' };
      }
      return { mode: null, label: host || 'Unsupported page' };
    } catch (_) {
      return { mode: null, label: 'Unsupported page' };
    }
  }

  function renderStats(mode, payload) {
    if (!payload) {
      els.statsGrid.classList.add('hidden');
      return;
    }

    if (mode === 'pw') {
      const stats = payload.stats || {};
      els.stat1Num.textContent = String(stats.chapters || 0);
      els.stat1Name.textContent = 'Chapters';
      els.stat2Num.textContent = String(stats.lectures || 0);
      els.stat2Name.textContent = 'Lectures';
      els.stat3Num.textContent = String((stats.dpps || 0) + (stats.notes || 0));
      els.stat3Name.textContent = 'DPPs/Notes';
      els.statsGrid.classList.remove('hidden');
    } else if (mode === 'gategrind') {
      const totals = payload.totals || {};
      els.stat1Num.textContent = String(totals.pyqSolved || 0);
      els.stat1Name.textContent = 'PYQ Solved';
      els.stat2Num.textContent = String(totals.pyqTotal || 0);
      els.stat2Name.textContent = 'PYQ Total';
      els.stat3Num.textContent = String(totals.testCount || 0);
      els.stat3Name.textContent = 'Tests';
      els.statsGrid.classList.remove('hidden');
    }
  }

  async function copyJsonToClipboard(payload) {
    const text = JSON.stringify(payload, null, 2);
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (_) {
      // Fall through to execCommand fallback.
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (_) {
      return false;
    }
  }

  function downloadJson(mode, payload) {
    const dateStamp = new Date().toISOString().slice(0, 10);
    const filename = `gcc-${mode || 'sync'}-${dateStamp}.json`;
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return filename;
  }

  function formatDiffSummary(data) {
    if (!data || typeof data !== 'object') return '';
    const d = data.counts || data.diff || data.summary || data;
    const added = typeof d.added === 'number' ? d.added : Array.isArray(d.added) ? d.added.length : typeof d.addedCount === 'number' ? d.addedCount : null;
    const updated = typeof d.updated === 'number' ? d.updated : Array.isArray(d.updated) ? d.updated.length : typeof d.updatedCount === 'number' ? d.updatedCount : null;
    const kept = typeof d.kept === 'number' ? d.kept : Array.isArray(d.kept) ? d.kept.length : typeof d.keptCount === 'number' ? d.keptCount : null;
    const parts = [];
    if (added !== null) parts.push(`+${added}`);
    if (updated !== null) parts.push(`~${updated}`);
    if (kept !== null) parts.push(`=${kept}`);
    return parts.length > 0 ? ` Diff: ${parts.join(' / ')}.` : '';
  }

  function setBusy(busy) {
    state.busy = busy;
    els.extractBtn.disabled = busy || !state.mode;
    els.copyBtn.disabled = busy || !state.lastPayload;
    els.downloadBtn.disabled = busy || !state.lastPayload;
    els.extractBtnLabel.textContent = busy ? 'Extracting...' : 'Extract & Send to Preview';
  }

  async function handleExtractAndSend() {
    if (!state.activeTab || !state.mode || state.busy) return;
    setBusy(true);
    els.downloadBtn.classList.remove('highlight');

    const msgType = state.mode === 'pw' ? 'GCC_EXTRACT_PW' : 'GCC_EXTRACT_GATEGRIND';
    const endpoint = state.mode === 'pw' ? '/api/sync/preview/pw' : '/api/sync/preview/gategrind';

    try {
      setStatus(
        '',
        'cobalt',
        state.mode === 'gategrind'
          ? `Reading authenticated GATE Grind progress via site API (token stays in this tab)...`
          : `Reading visible semantic data from ${els.siteBadge.textContent}...`
      );
      let response;
      try {
        response = await sendTabMessage(state.activeTab.id, { type: msgType });
      } catch (err) {
        const msg = err && err.message ? err.message : '';
        if (/receiving end does not exist|could not establish connection/i.test(msg)) {
          setStatus(
            'warn',
            'amber',
            'Content script not active on this tab yet. Refresh the tab once after loading the temporary add-on (or use the permanent bookmarklet).'
          );
          return;
        }
        throw err;
      }

      if (!response || !response.ok || !response.payload) {
        setStatus('error', 'red', (response && response.error) || 'Extractor returned no data.');
        return;
      }

      const payload = response.payload;
      state.lastPayload = payload;
      els.copyBtn.disabled = false;
      els.downloadBtn.disabled = false;
      renderStats(state.mode, payload);

      const warnings = Array.isArray(payload.warnings) ? payload.warnings : [];
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4000);

      try {
        const res = await fetch(`${API_BASE}${endpoint}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });
        clearTimeout(timer);

        if (res.ok) {
          let previewData = null;
          try {
            previewData = await res.json();
          } catch (_) {
            previewData = null;
          }
          setHealthUi(true, `Connected to ${API_BASE}`);
          const warnNote = warnings.length > 0 ? ` Note: ${warnings[0]}` : '';
          const autoApplied = Boolean(previewData && previewData.autoApplied === true);
          setStatus(
            'ok',
            'olive',
            autoApplied
              ? `Synced & auto-applied via ${endpoint}.${formatDiffSummary(previewData)}${warnNote}`
              : `Sent to ${endpoint}.${formatDiffSummary(previewData)} Open GATE Command Center to review & apply.${warnNote}`
          );
          return;
        }

        // Server responded with error -> copy JSON fallback so user never loses extraction
        const copied = await copyJsonToClipboard(payload);
        els.downloadBtn.classList.add('highlight');
        setStatus(
          'warn',
          'amber',
          `API returned HTTP ${res.status}. ${copied ? 'JSON auto-copied to clipboard' : 'Use Download JSON'} — paste it into Sync Preview modal.`
        );
      } catch (_) {
        clearTimeout(timer);
        setHealthUi(false, `${API_BASE} unreachable`);
        const copied = await copyJsonToClipboard(payload);
        els.downloadBtn.classList.add('highlight');
        setStatus(
          'warn',
          'amber',
          `Local server unreachable/blocked. ${copied ? 'JSON auto-copied to clipboard!' : 'Click Download JSON.'} Paste it in Sync Preview modal or start the server.`
        );
      }
    } catch (err) {
      setStatus('error', 'red', err && err.message ? err.message : 'Unexpected extraction error.');
    } finally {
      setBusy(false);
    }
  }

  async function init() {
    els.healthBtn.addEventListener('click', () => {
      checkHealth();
    });
    els.extractBtn.addEventListener('click', () => {
      handleExtractAndSend();
    });
    els.copyBtn.addEventListener('click', async () => {
      if (!state.lastPayload) return;
      const ok = await copyJsonToClipboard(state.lastPayload);
      setStatus(
        ok ? 'ok' : 'error',
        ok ? 'olive' : 'red',
        ok ? 'JSON copied to clipboard. Paste in Sync Preview modal.' : 'Clipboard copy blocked. Use Download JSON.'
      );
    });
    els.downloadBtn.addEventListener('click', () => {
      if (!state.lastPayload) return;
      const filename = downloadJson(state.mode, state.lastPayload);
      setStatus('ok', 'olive', `Downloaded ${filename}. Import it via Sync Preview modal.`);
    });
    els.openAppBtn.addEventListener('click', () => {
      openTab(`${API_BASE}/`);
    });

    const healthPromise = checkHealth();
    try {
      const tab = await queryActiveTab();
      state.activeTab = tab;
      const detected = detectModeFromUrl(tab && tab.url);
      state.mode = detected.mode;
      els.siteBadge.textContent = detected.label;

      if (detected.mode === 'pw') {
        els.endpointText.textContent = '/api/sync/preview/pw';
        els.extractBtn.disabled = false;
        setStatus('', 'cobalt', 'PW tab detected. Ready to extract headings, lecture durations, DPPs & notes.');
      } else if (detected.mode === 'gategrind') {
        els.endpointText.textContent = '/api/sync/preview/gategrind';
        els.extractBtn.disabled = false;
        setStatus('', 'cobalt', 'GATE Grind tab detected. Ready to fetch authenticated progress via site API (token stays in this tab).');
      } else {
        els.endpointText.textContent = '127.0.0.1:3001';
        els.extractBtn.disabled = true;
        setStatus('warn', 'amber', 'Navigate to pw.live or thegategrind.online to extract curriculum or PYQ stats.');
      }
    } catch (err) {
      els.siteBadge.textContent = 'Tab unavailable';
      setStatus('error', 'red', err && err.message ? err.message : 'Unable to read active tab.');
    }

    await healthPromise;
  }

  init();
})();
