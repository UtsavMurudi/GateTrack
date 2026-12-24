import fs from 'node:fs';
import path from 'node:path';
import type { BrowserContext, Page } from 'playwright-core';
import type {
  GateGrindSyncPayload,
  IncomingPwChapter,
  IncomingPwDpp,
  IncomingPwSubject,
  PwAutoJobState,
  PwAutoLogEntry,
  PwAutoScanRequest,
  PwPinSourceRequest,
  PwSyncPayload,
  SubjectSourceBinding,
} from '../types.js';
import { getDatabase, mutateDatabase } from '../store.js';
import { normalizeText } from './aliasMapper.js';
import { storePendingPreview } from './previewQueue.js';
import { previewPwSync } from './syncDiff.js';
import { readEnvValue } from './ticktick.js';

const PROFILE_DIR = path.join(process.cwd(), 'server', 'data', 'pw-browser-profile');
const MAX_LOGS = 80;

const PW_DEFAULT_URL = 'https://www.pw.live/study/batches';
const GATEGRIND_DEFAULT_URL = 'https://thegategrind.online/';

let activeContext: BrowserContext | null = null;
let activePage: Page | null = null;
let cancelRequested = false;
let scanInFlight = false;

let jobState: PwAutoJobState = {
  status: 'idle',
  target: null,
  browserOpen: false,
  chromePath: null,
  currentUrl: null,
  currentSubject: null,
  currentChapter: null,
  subjectsFound: 0,
  chaptersFound: 0,
  lecturesFound: 0,
  dppsFound: 0,
  previewId: null,
  error: null,
  logs: [],
  updatedAt: new Date().toISOString(),
};

function pushLog(level: PwAutoLogEntry['level'], message: string): void {
  const entry: PwAutoLogEntry = {
    at: new Date().toISOString(),
    level,
    message,
  };
  jobState.logs = [...jobState.logs.slice(-(MAX_LOGS - 1)), entry];
  jobState.updatedAt = entry.at;
}

export function detectChromeExecutable(): string | null {
  const candidates = [
    readEnvValue('CHROME_PATH') ?? undefined,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    process.env.LOCALAPPDATA
      ? path.join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe')
      : undefined,
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ].filter((p): p is string => Boolean(p));

  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch {
      // ignore access errors
    }
  }
  return null;
}

export function getPwProfileDir(): string {
  return PROFILE_DIR;
}

export function getAutoJobState(): PwAutoJobState {
  const chromePath = detectChromeExecutable();
  return {
    ...jobState,
    chromePath,
    browserOpen: Boolean(activeContext),
    logs: [...jobState.logs],
  };
}

/**
 * Pure helper: detects whether a visible page is asking the user to log in / enter OTP.
 * Never attempts to read, autofill, or bypass credentials.
 */
export function detectAuthWall(visibleText: string, url = ''): boolean {
  const lowerUrl = url.toLowerCase();
  if (/\/login|\/sign-?in|\/auth|\/otp/.test(lowerUrl)) return true;
  const text = visibleText.slice(0, 3000);
  return /\b(?:enter\s+(?:your\s+)?mobile\s+number|verify\s+otp|get\s+otp|login\s*\/\s*register|sign\s+in\s+to\s+continue|enter\s+otp\s+sent)\b/i.test(
    text,
  );
}

/**
 * Pure helper: detects whether a page shows a CAPTCHA / anti-bot / rate-limit block.
 * Worker always pauses and never attempts to solve or bypass challenges.
 */
export function detectCaptchaWall(visibleText: string): boolean {
  const text = visibleText.slice(0, 3000);
  return /\b(?:verify\s+you\s+are\s+human|i'?m\s+not\s+a\s+robot|captcha|turnstile|cloudflare|too\s+many\s+attempts|security\s+check|access\s+denied)\b/i.test(
    text,
  );
}

/**
 * Pure helper: merges & deduplicates subjects, chapters, lectures, and DPPs
 * collected across multi-step traversal (batch + pinned Khazana playlists).
 */
export function mergeScannedSubjects(subjects: IncomingPwSubject[]): IncomingPwSubject[] {
  const byKey = new Map<string, IncomingPwSubject>();

  for (const subj of subjects) {
    const cleanName = subj.name.trim();
    if (!cleanName) continue;
    const subjKey = normalizeText(cleanName);
    let target = byKey.get(subjKey);

    if (!target) {
      target = {
        name: cleanName,
        code: subj.code,
        externalId: subj.externalId,
        originTag: subj.originTag,
        sourceBinding: subj.sourceBinding ? { ...subj.sourceBinding } : undefined,
        chapters: [],
        dpps: [],
      };
      byKey.set(subjKey, target);
    } else {
      if (subj.sourceBinding) {
        target.sourceBinding = { ...target.sourceBinding, ...subj.sourceBinding };
      }
      if (subj.originTag && !target.originTag) {
        target.originTag = subj.originTag;
      }
    }

    const chMap = new Map<string, IncomingPwChapter>();
    for (const ch of target.chapters) {
      chMap.set(`${normalizeText(ch.title)}|${normalizeText(ch.originTag ?? '')}`, ch);
    }

    for (const ch of subj.chapters ?? []) {
      const chTitle = ch.title.trim();
      if (!chTitle) continue;
      const origin = ch.originTag ?? subj.originTag;
      const chKey = `${normalizeText(chTitle)}|${normalizeText(origin ?? '')}`;
      let targetCh = chMap.get(chKey);
      if (!targetCh) {
        targetCh = {
          title: chTitle,
          order: target.chapters.length + 1,
          externalId: ch.externalId,
          notes: ch.notes,
          originTag: origin,
          lectures: [],
        };
        target.chapters.push(targetCh);
        chMap.set(chKey, targetCh);
      }

      const lecSeen = new Set(
        targetCh.lectures.map((l) => `${normalizeText(l.title)}|${l.durationMinutes ?? 0}`),
      );
      for (const lec of ch.lectures ?? []) {
        const lTitle = lec.title.trim();
        if (!lTitle) continue;
        const lKey = `${normalizeText(lTitle)}|${lec.durationMinutes ?? 0}`;
        if (lecSeen.has(lKey)) continue;
        lecSeen.add(lKey);
        targetCh.lectures.push({
          ...lec,
          title: lTitle,
          order: targetCh.lectures.length + 1,
          originTag: lec.originTag ?? origin,
        });
      }
    }

    const dppList = target.dpps ?? [];
    const dppSeen = new Set(dppList.map((d) => normalizeText(d.title)));
    for (const dpp of subj.dpps ?? []) {
      const dTitle = dpp.title.trim();
      if (!dTitle) continue;
      const dKey = normalizeText(dTitle);
      if (dppSeen.has(dKey)) continue;
      dppSeen.add(dKey);
      dppList.push({ ...dpp, title: dTitle });
    }
    target.dpps = dppList;
  }

  return [...byKey.values()];
}

function updateCountsFromSubjects(subjects: IncomingPwSubject[]): void {
  let chapters = 0;
  let lectures = 0;
  let dpps = 0;
  for (const s of subjects) {
    chapters += s.chapters.length;
    dpps += s.dpps?.length ?? 0;
    for (const ch of s.chapters) {
      lectures += ch.lectures.length;
    }
  }
  jobState.subjectsFound = subjects.length;
  jobState.chaptersFound = chapters;
  jobState.lecturesFound = lectures;
  jobState.dppsFound = dpps;
  jobState.updatedAt = new Date().toISOString();
}

async function ensureBrowserOpen(targetUrl: string, target: 'pw' | 'gategrind'): Promise<Page> {
  const chromePath = detectChromeExecutable();
  if (!chromePath) {
    throw new Error(
      'Google Chrome or Microsoft Edge was not found on this PC. Install Chrome or set CHROME_PATH in server/.env.',
    );
  }

  jobState.chromePath = chromePath;
  jobState.target = target;
  jobState.error = null;

  if (activeContext && activePage && !activePage.isClosed()) {
    await activePage.bringToFront().catch(() => undefined);
    if (targetUrl && targetUrl !== activePage.url()) {
      await activePage.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
    }
    jobState.currentUrl = activePage.url();
    return activePage;
  }

  fs.mkdirSync(PROFILE_DIR, { recursive: true });
  jobState.status = 'launching';
  pushLog('info', `Launching Chrome sync browser (${path.basename(chromePath)}) with local profile...`);

  const { chromium } = await import('playwright-core');
  activeContext = await chromium.launchPersistentContext(PROFILE_DIR, {
    executablePath: chromePath,
    headless: false,
    viewport: { width: 1280, height: 820 },
    args: ['--no-first-run', '--no-default-browser-check'],
  });

  activeContext.on('close', () => {
    activeContext = null;
    activePage = null;
    jobState.browserOpen = false;
    if (jobState.status === 'launching' || jobState.status === 'awaiting_login') {
      jobState.status = 'idle';
    }
    pushLog('info', 'Sync browser window closed.');
  });

  const existing = activeContext.pages();
  activePage = existing.length > 0 ? existing[0] : await activeContext.newPage();
  jobState.browserOpen = true;

  await activePage.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
  jobState.currentUrl = activePage.url();
  return activePage;
}

export async function launchSyncBrowser(
  target: 'pw' | 'gategrind',
  customUrl?: string,
): Promise<PwAutoJobState> {
  const url =
    customUrl?.trim() || (target === 'pw' ? PW_DEFAULT_URL : GATEGRIND_DEFAULT_URL);

  try {
    const page = await ensureBrowserOpen(url, target);
    await page.waitForTimeout(900).catch(() => undefined);

    const visibleText = await page
      .evaluate(() => document.body?.innerText?.slice(0, 3000) ?? '')
      .catch(() => '');
    const pageUrl = page.url();
    jobState.currentUrl = pageUrl;

    if (detectCaptchaWall(visibleText)) {
      jobState.status = 'paused_captcha';
      pushLog(
        'warn',
        target === 'pw'
          ? 'Security check / CAPTCHA detected on pw.live. Use the PW.live (Zen Browser) Bookmarklet or Extension inside your normal logged-in tab instead.'
          : 'Security check / CAPTCHA detected. Complete it manually in Chrome before clicking Scan.',
      );
    } else if (target === 'pw' && detectAuthWall(visibleText, pageUrl)) {
      jobState.status = 'awaiting_login';
      pushLog(
        'info',
        'Please log in normally inside the Chrome window (OTP/phone) and open your target batch or Khazana teacher course.',
      );
    } else {
      jobState.status = 'idle';
      pushLog(
        'success',
        target === 'pw'
          ? 'Sync browser ready. Navigate to your batch or Khazana faculty page, then click Scan or Pin.'
          : 'Sync browser ready on The GATE Grind. Click Scan GATE Grind to import progress.',
      );
    }
  } catch (err) {
    jobState.status = 'error';
    jobState.error = err instanceof Error ? err.message : 'Failed to launch sync browser.';
    pushLog('error', jobState.error);
  }

  return getAutoJobState();
}

/**
 * Runs a resilient semantic PW DOM extractor inside the live Playwright page.
 * Mirrors extension/content/pw-extractor.js without brittle obfuscated class names
 * and without touching cookies, passwords, OTPs, or localStorage tokens.
 */
async function extractCurrentPwPage(
  page: Page,
  overrideSubjectName?: string,
): Promise<{
  subjectName: string;
  chapters: IncomingPwChapter[];
  dpps: IncomingPwDpp[];
}> {
  return page.evaluate((forcedSubject?: string) => {
    const SKIP_TAGS = new Set([
      'SCRIPT',
      'STYLE',
      'NOSCRIPT',
      'TEMPLATE',
      'SVG',
      'PATH',
      'FORM',
      'INPUT',
      'TEXTAREA',
      'SELECT',
      'IFRAME',
    ]);
    const DURATION_HMS = /\b(\d{1,2}):([0-5]\d):([0-5]\d)\b/;
    const DURATION_HM = /\b(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours)\s*(?:(\d{1,2})\s*(?:m|min|mins|minute|minutes))?\b/i;
    const DURATION_M = /\b(\d{1,3})\s*(?:m|min|mins|minute|minutes)\b/i;
    const DURATION_MS = /(?:^|[\s(\[|·•-])(\d{1,3}):([0-5]\d)(?=$|[\s)\]|·•-])/;
    const CLOCK_GUARD = /\b(?:am|pm|ist|utc|gmt)\b|\b(?:at|@)\s*\d{1,2}:\d{2}/i;
    const DPP_RE = /\b(?:dpp|daily\s*practice|practice\s*sheet|assignment|worksheet)\b/i;
    const LEC_RE = /\b(?:lecture|lec|class|session|video|lesson)\s*#?\d*\b/i;
    const DONE_RE = /\b(?:completed|watched|done|100\s*%)\b/i;
    const Q_RE = /\b(\d{1,3})\s*(?:q|qs|ques|questions?)\b/i;
    const NOISE_RE = /^(?:watch(?:\s*now)?|play|resume|start|download|view|open|pdf|notes?|dpp|quiz|completed|all|more|less|back|next|previous|home|batches?|study|khazana|profile|login)$/i;

    const norm = (s: string | null | undefined) =>
      String(s || '').replace(/\s+/g, ' ').trim();

    const safeEl = (el: Element | null): boolean => {
      if (!el) return false;
      if (SKIP_TAGS.has(el.tagName)) return false;
      if (el.closest('form')) return false;
      return true;
    };

    const parseDur = (text: string): { minutes: number; raw: string } | null => {
      const hms = text.match(DURATION_HMS);
      if (hms) {
        const mins = parseInt(hms[1], 10) * 60 + parseInt(hms[2], 10) + Math.round(parseInt(hms[3], 10) / 60);
        if (mins >= 1 && mins <= 720) return { minutes: mins, raw: hms[0] };
      }
      const hm = text.match(DURATION_HM);
      if (hm) {
        const mins = Math.round(parseFloat(hm[1]) * 60 + (hm[2] ? parseInt(hm[2], 10) : 0));
        if (mins >= 5 && mins <= 720) return { minutes: mins, raw: hm[0].trim() };
      }
      const m = text.match(DURATION_M);
      if (m) {
        const mins = parseInt(m[1], 10);
        if (mins >= 5 && mins <= 600) return { minutes: mins, raw: m[0].trim() };
      }
      if (!CLOCK_GUARD.test(text)) {
        const ms = text.match(DURATION_MS);
        if (ms) {
          const first = parseInt(ms[1], 10);
          const second = parseInt(ms[2], 10);
          if (first >= 1 && first <= 300) {
            return { minutes: Math.max(1, first + Math.round(second / 60)), raw: `${ms[1]}:${ms[2]}` };
          }
        }
      }
      return null;
    };

    const clean = (raw: string, durRaw?: string) => {
      let t = norm(raw);
      if (durRaw) t = t.replace(durRaw, ' ');
      return t
        .replace(/\b(?:watch(?:\s*now)?|play(?:\s*video)?|resume|download|view\s*pdf|open\s*notes?|completed|watched|recorded|upcoming|live\s*class)\b/gi, ' ')
        .replace(/[|•·]+/g, ' ')
        .replace(/^[\s\-–—:,;./]+|[\s\-–—:,;./]+$/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 150);
    };

    const validTitle = (t: string) =>
      t.length >= 3 && t.length <= 155 && !NOISE_RE.test(t) && !/^[\d\s:./-]+$/.test(t);

    const safeHref = (el: Element): string | undefined => {
      const a = el.tagName === 'A' ? el : el.querySelector('a[href]');
      const href = a?.getAttribute('href');
      if (!href || href.startsWith('#') || /^javascript:/i.test(href)) return undefined;
      try {
        const url = new URL(href, window.location.href);
        if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
        for (const k of Array.from(url.searchParams.keys())) {
          if (/token|auth|sig|key|jwt|otp|session|expires|policy/i.test(k)) {
            url.searchParams.delete(k);
          }
        }
        return url.toString();
      } catch {
        return undefined;
      }
    };

    const headings = Array.from(document.querySelectorAll('h1, [role="heading"][aria-level="1"], h2'))
      .filter(safeEl)
      .map((el) => clean(el.textContent || ''))
      .filter((t) => validTitle(t) && t.length <= 90);

    const subjectName = forcedSubject || headings[0] || clean(document.title.split(/[|\-–—]/)[0] || '') || 'PW Imported Subject';

    const root = document.querySelector('main, [role="main"]') || document.body;
    const chaptersMap = new Map<string, Array<{ title: string; durationMinutes?: number; durationText?: string; notesUrl?: string; completed?: boolean }>>();
    const dpps: Array<{ title: string; chapterTag?: string; questionCount?: number; completed?: boolean; notes?: string }> = [];

    const findNearestHeading = (el: Element): string => {
      const sec = el.closest('details, section, article, [role="region"]');
      const hd = sec?.querySelector('summary, h2, h3, h4, h5, [role="heading"]');
      if (hd && !hd.contains(el)) {
        const t = clean(hd.textContent || '');
        if (validTitle(t) && t.length <= 95) return t;
      }
      let cur: Element | null = el;
      for (let d = 0; d < 4 && cur; d++) {
        let prev = cur.previousElementSibling;
        let steps = 0;
        while (prev && steps < 10) {
          if (/^H[2-6]$/.test(prev.tagName) || prev.tagName === 'SUMMARY') {
            const t = clean(prev.textContent || '');
            if (validTitle(t) && t.length <= 95) return t;
          }
          prev = prev.previousElementSibling;
          steps++;
        }
        cur = cur.parentElement;
      }
      return 'General Lectures';
    };

    const rows = Array.from(
      root.querySelectorAll('li, tr, article, [role="listitem"], [role="row"], a[href], div'),
    ).filter(safeEl);

    const seenRows = new Set<string>();
    for (const el of rows) {
      if (el.tagName === 'DIV' && el.children.length > 4) continue;
      const text = norm(el.textContent);
      if (text.length < 5 || text.length > 320) continue;
      const dur = parseDur(text);
      const isDpp = DPP_RE.test(text);
      const hasLec = LEC_RE.test(text);
      if (!dur && !isDpp && !hasLec) continue;

      const rowKey = text.toLowerCase();
      if (seenRows.has(rowKey)) continue;
      seenRows.add(rowKey);

      const href = safeHref(el);
      const chTitle = findNearestHeading(el);

      if (isDpp && !dur) {
        const title = clean(text);
        if (validTitle(title)) {
          const qMatch = text.match(Q_RE);
          dpps.push({
            title,
            chapterTag: chTitle !== 'General Lectures' ? chTitle : undefined,
            questionCount: qMatch ? parseInt(qMatch[1], 10) : undefined,
            completed: DONE_RE.test(text),
            notes: href,
          });
        }
        continue;
      }

      if (dur || hasLec) {
        const title = clean(text, dur?.raw);
        if (!validTitle(title)) continue;
        const notesUrl = href && /\.pdf(?:$|\?)/i.test(href) ? href : undefined;
        if (!chaptersMap.has(chTitle)) chaptersMap.set(chTitle, []);
        chaptersMap.get(chTitle)!.push({
          title,
          durationMinutes: dur?.minutes ?? 90,
          durationText: dur?.raw,
          notesUrl,
          completed: DONE_RE.test(text),
        });
      }
    }

    const chapters = [...chaptersMap.entries()].map(([title, lectures], idx) => ({
      title,
      order: idx + 1,
      lectures: lectures.map((l, li) => ({ ...l, order: li + 1 })),
    }));

    return { subjectName, chapters, dpps };
  }, overrideSubjectName);
}

/**
 * Clicks closed accordion/chapter buttons once gently to reveal hidden lecture lists.
 */
async function expandVisibleChapters(page: Page, maxClicks = 25): Promise<number> {
  const handles = await page.$$('details:not([open]) > summary, button[aria-expanded="false"]');
  let clicked = 0;
  for (const h of handles) {
    if (cancelRequested || clicked >= maxClicks) break;
    const text = (await h.innerText().catch(() => '')).trim();
    if (!text || text.length > 100) continue;
    if (/logout|delete|buy|upgrade|login|filter|sort|profile|menu/i.test(text)) continue;
    await h.click({ timeout: 2000 }).catch(() => undefined);
    clicked++;
    await page.waitForTimeout(350).catch(() => undefined);
  }
  return clicked;
}

/**
 * Discovers visible subject cards/tabs on a PW batch page.
 */
async function discoverSubjectLinks(page: Page, maxSubjects = 18): Promise<Array<{ name: string; href: string }>> {
  return page.evaluate((limit: number) => {
    const NOISE = /^(?:home|batches?|study|khazana|test\s*series|store|library|downloads?|notices?|announcements?|schedule|doubts?|profile|settings|login|logout|buy|enroll|explore|all\s*classes|today|upcoming|description|about|overview|faq|dpps?)$/i;
    const norm = (s: string | null | undefined) => String(s || '').replace(/\s+/g, ' ').trim();
    const out: Array<{ name: string; href: string }> = [];
    const seen = new Set<string>();

    const anchors = Array.from(document.querySelectorAll('a[href]'));
    for (const a of anchors) {
      const href = a.getAttribute('href') || '';
      if (!href || href.startsWith('#') || /^javascript:/i.test(href)) continue;
      if (!/subject|classes|chapter|lecture|khazana|topic/i.test(href)) continue;
      const text = norm(a.textContent).slice(0, 75);
      if (!text || text.length < 3 || NOISE.test(text)) continue;
      let abs = '';
      try {
        abs = new URL(href, window.location.href).toString();
      } catch {
        continue;
      }
      if (seen.has(abs)) continue;
      seen.add(abs);
      out.push({ name: text, href: abs });
      if (out.length >= limit) break;
    }
    return out;
  }, maxSubjects);
}

/**
 * Multi-route sequential GATE Grind scanner with per-route auth/error isolation.
 */
export async function scanGateGrindAllRoutes(
  _page: Page,
  _preferredBranch?: string,
  _requestedRoutes?: string[],
): Promise<GateGrindSyncPayload> {
  throw new Error(
    'Automated GATE Grind scanning is disabled. Run the bookmarklet or extension in your logged-in GATE Grind tab.',
  );
}

async function checkPageGuards(page: Page): Promise<'ok' | 'login' | 'captcha'> {
  const text = await page
    .evaluate(() => document.body?.innerText?.slice(0, 3000) ?? '')
    .catch(() => '');
  const url = page.url();
  jobState.currentUrl = url;
  if (detectCaptchaWall(text)) return 'captcha';
  if (detectAuthWall(text, url)) return 'login';
  return 'ok';
}

export async function runAutoScan(req: PwAutoScanRequest): Promise<PwAutoJobState> {
  if (scanInFlight) {
    throw new Error('A sync scan is already running.');
  }

  scanInFlight = true;
  cancelRequested = false;
  jobState.status = 'scanning';
  jobState.error = null;
  jobState.previewId = null;
  jobState.subjectsFound = 0;
  jobState.chaptersFound = 0;
  jobState.lecturesFound = 0;
  jobState.dppsFound = 0;

  try {
    if (req.mode === 'gategrind') {
      jobState.status = 'error';
      jobState.error =
        'Automated GATE Grind scanning is disabled. Use the GATE Grind bookmarklet or companion extension from your logged-in browser tab; the worker only scans pw.live.';
      pushLog('error', jobState.error);
      return getAutoJobState();
    }

    const db = getDatabase();
    const collectedSubjects: IncomingPwSubject[] = [];
    const pinnedSubject = req.subjectId
      ? db.subjects.find((s) => s.id === req.subjectId)
      : undefined;

    const initialUrl =
      req.mode === 'pinned_subject' && pinnedSubject?.sourceBinding?.sourceUrl
        ? pinnedSubject.sourceBinding.sourceUrl
        : activePage && !activePage.isClosed()
          ? activePage.url()
          : PW_DEFAULT_URL;

    const page = await ensureBrowserOpen(initialUrl, 'pw');
    await page.waitForTimeout(900);

    const guard = await checkPageGuards(page);
    if (guard === 'captcha') {
      jobState.status = 'paused_captcha';
      pushLog(
        'warn',
        'Security check / CAPTCHA detected on pw.live. Use the PW.live (Zen Browser) Bookmarklet or Extension inside your normal logged-in tab instead.',
      );
      return getAutoJobState();
    }
    if (guard === 'login') {
      jobState.status = 'awaiting_login';
      pushLog('warn', 'Not logged into pw.live yet. Log in normally in Chrome, open your batch, and retry.');
      return getAutoJobState();
    }

    if (req.mode === 'current_page' || req.mode === 'pinned_subject') {
      const targetName = pinnedSubject?.name;
      const binding: SubjectSourceBinding | undefined = pinnedSubject
        ? {
            kind: pinnedSubject.sourceBinding?.kind ?? 'khazana',
            sourceUrl: page.url(),
            programLabel: req.programLabel ?? pinnedSubject.sourceBinding?.programLabel,
            facultyName: req.facultyName ?? pinnedSubject.sourceBinding?.facultyName,
            switchMode: req.switchMode ?? pinnedSubject.sourceBinding?.switchMode ?? 'merge_keep_progress',
          }
        : req.facultyName
          ? {
              kind: 'khazana',
              sourceUrl: page.url(),
              programLabel: req.programLabel,
              facultyName: req.facultyName,
              switchMode: req.switchMode ?? 'merge_keep_progress',
            }
          : undefined;

      pushLog('info', `Expanding visible chapters on ${targetName ?? 'current PW page'}...`);
      await expandVisibleChapters(page);
      const extracted = await extractCurrentPwPage(page, targetName);
      const originTag = binding?.kind === 'khazana'
        ? binding.facultyName ? `Khazana · ${binding.facultyName}` : 'Khazana'
        : undefined;

      collectedSubjects.push({
        name: extracted.subjectName,
        chapters: extracted.chapters.map((ch) => ({
          ...ch,
          originTag,
          lectures: ch.lectures.map((l) => ({ ...l, originTag })),
        })),
        dpps: extracted.dpps,
        originTag,
        sourceBinding: binding,
      });
    } else {
      // 'batch' or 'all_sources'
      const batchUrl = page.url();
      const maxSubjects = Math.max(1, Math.min(25, req.maxSubjects ?? 16));
      pushLog('info', `Discovering subjects on batch page: ${batchUrl}`);
      const links = await discoverSubjectLinks(page, maxSubjects);

      if (links.length === 0) {
        pushLog('info', 'No separate subject links found — scanning expanded chapters on this page directly.');
        await expandVisibleChapters(page);
        const extracted = await extractCurrentPwPage(page);
        collectedSubjects.push({
          name: extracted.subjectName,
          chapters: extracted.chapters,
          dpps: extracted.dpps,
        });
      } else {
        pushLog('info', `Found ${links.length} subject link(s). Starting paced scan...`);
        for (const link of links) {
          if (cancelRequested) {
            jobState.status = 'cancelled';
            pushLog('warn', 'Scan cancelled by user.');
            return getAutoJobState();
          }

          // Skip batch subjects already pinned to Khazana when respectPinnedKhazana is enabled
          const matchedPinned = db.subjects.find(
            (s) =>
              s.sourceBinding?.kind === 'khazana' &&
              normalizeText(s.name) === normalizeText(link.name),
          );
          if (req.respectPinnedKhazana !== false && matchedPinned) {
            pushLog(
              'info',
              `Skipping "${link.name}" during batch scan (pinned to Khazana${matchedPinned.sourceBinding?.facultyName ? ` · ${matchedPinned.sourceBinding.facultyName}` : ''}).`,
            );
            continue;
          }

          jobState.currentSubject = link.name;
          pushLog('info', `Opening subject: ${link.name}`);
          await page.goto(link.href, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => undefined);
          await page.waitForTimeout(800);

          const subGuard = await checkPageGuards(page);
          if (subGuard === 'captcha') {
            jobState.status = 'paused_captcha';
            pushLog('warn', `Paused on "${link.name}" — CAPTCHA detected. Finish manually in Chrome.`);
            break;
          }

          await expandVisibleChapters(page);
          const extracted = await extractCurrentPwPage(page, link.name);
          collectedSubjects.push({
            name: extracted.subjectName,
            chapters: extracted.chapters,
            dpps: extracted.dpps,
            originTag: 'Main Batch',
          });
          updateCountsFromSubjects(mergeScannedSubjects(collectedSubjects));
          await page.waitForTimeout(600);
        }
      }

      // If 'all_sources', also scan every Khazana-pinned subject's saved URL
      if (req.mode === 'all_sources' && !cancelRequested) {
        const pinnedSubjects = db.subjects.filter(
          (s) => s.sourceBinding?.kind === 'khazana' && s.sourceBinding.sourceUrl,
        );
        for (const ps of pinnedSubjects) {
          if (cancelRequested) break;
          jobState.currentSubject = `${ps.name} (Khazana)`;
          pushLog(
            'info',
            `Scanning pinned Khazana source: ${ps.name}${ps.sourceBinding?.facultyName ? ` · ${ps.sourceBinding.facultyName}` : ''}`,
          );
          await page.goto(ps.sourceBinding!.sourceUrl!, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => undefined);
          await page.waitForTimeout(850);
          const khGuard = await checkPageGuards(page);
          if (khGuard === 'captcha') {
            jobState.status = 'paused_captcha';
            pushLog('warn', `Paused on Khazana "${ps.name}" — CAPTCHA detected. Complete it manually in Chrome.`);
            break;
          }
          if (khGuard === 'login') {
            jobState.status = 'awaiting_login';
            pushLog('warn', `Paused on Khazana "${ps.name}" — login required. Log in manually in Chrome.`);
            break;
          }
          await expandVisibleChapters(page);
          const extracted = await extractCurrentPwPage(page, ps.name);
          const originTag = ps.sourceBinding?.facultyName
            ? `Khazana · ${ps.sourceBinding.facultyName}`
            : 'Khazana';
          collectedSubjects.push({
            name: ps.name,
            chapters: extracted.chapters.map((ch) => ({
              ...ch,
              originTag,
              lectures: ch.lectures.map((l) => ({ ...l, originTag })),
            })),
            dpps: extracted.dpps,
            originTag,
            sourceBinding: ps.sourceBinding,
          });
          updateCountsFromSubjects(mergeScannedSubjects(collectedSubjects));
        }
      }
    }

    if (cancelRequested) {
      jobState.status = 'cancelled';
      pushLog('warn', 'Scan cancelled by user — partial results discarded.');
      return getAutoJobState();
    }

    const merged = mergeScannedSubjects(collectedSubjects);
    updateCountsFromSubjects(merged);

    if (merged.length === 0) {
      jobState.status = 'error';
      jobState.error = 'No subjects or lectures detected on the open page. Open a batch or Khazana course page and try again.';
      pushLog('warn', jobState.error);
      return getAutoJobState();
    }

    const payload: PwSyncPayload = {
      source: 'pw.live',
      capturedAt: new Date().toISOString(),
      scanMode: req.mode === 'all_sources' ? 'all_sources' : req.mode === 'batch' ? 'batch' : req.mode === 'pinned_subject' ? 'pinned_subject' : 'current_page',
      respectPinnedKhazana: req.respectPinnedKhazana !== false && req.mode === 'batch',
      subjects: merged,
    };

    const preview = previewPwSync(
      getDatabase(),
      payload,
      undefined,
      payload.respectPinnedKhazana,
    );
    storePendingPreview('pw', payload, preview);
    jobState.previewId = preview.previewId;
    jobState.currentSubject = null;
    jobState.currentChapter = null;

    if (jobState.status !== 'paused_captcha') {
      jobState.status = 'done';
    }
    pushLog(
      'success',
      `Scan complete! +${preview.counts.added} added, ~${preview.counts.updated} updated, =${preview.counts.kept} kept. Review in Sync Preview modal.`,
    );
  } catch (err) {
    jobState.status = 'error';
    jobState.error = err instanceof Error ? err.message : 'PW auto-scan failed.';
    pushLog('error', jobState.error);
  } finally {
    scanInFlight = false;
  }

  return getAutoJobState();
}

export async function pinCurrentSourceToSubject(req: PwPinSourceRequest): Promise<{
  binding: SubjectSourceBinding;
  jobState: PwAutoJobState;
}> {
  const sourceUrl =
    req.sourceUrl?.trim() || (activePage && !activePage.isClosed() ? activePage.url() : undefined);

  if (!sourceUrl) {
    throw new Error(
      'No URL provided and the sync Chrome window is not open. Open PW in Chrome and navigate to the faculty course first.',
    );
  }

  const binding: SubjectSourceBinding = {
    kind: req.kind ?? 'khazana',
    sourceUrl,
    programLabel: req.programLabel?.trim() || undefined,
    facultyName: req.facultyName?.trim() || undefined,
    switchMode: req.switchMode ?? 'merge_keep_progress',
    lastScannedAt: new Date().toISOString(),
  };

  mutateDatabase((db) => {
    const subj = db.subjects.find((s) => s.id === req.subjectId);
    if (!subj) {
      throw new Error('Target subject not found.');
    }
    subj.sourceBinding = binding;
    pushLog(
      'success',
      `Pinned "${subj.name}" to ${binding.kind === 'khazana' ? 'Khazana' : 'Batch'}${binding.facultyName ? ` · ${binding.facultyName}` : ''}.`,
    );
  });

  let state = getAutoJobState();
  if (req.scanNow) {
    state = await runAutoScan({
      mode: 'pinned_subject',
      subjectId: req.subjectId,
      facultyName: binding.facultyName,
      programLabel: binding.programLabel,
      switchMode: binding.switchMode,
    });
  }

  return { binding, jobState: state };
}

export async function cancelAutoJob(): Promise<PwAutoJobState> {
  cancelRequested = true;
  if (activeContext) {
    const ctx = activeContext;
    activeContext = null;
    activePage = null;
    await ctx.close().catch(() => undefined);
  }
  jobState.browserOpen = false;
  jobState.status = scanInFlight ? 'cancelled' : 'idle';
  pushLog('warn', 'Sync job stopped.');
  return getAutoJobState();
}
