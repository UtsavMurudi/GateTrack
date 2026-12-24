/**
 * GATE Command Center — Physics Wallah (pw.live) Semantic Extractor
 *
 * Strictly read-only, multi-strategy DOM extractor:
 *   - Uses semantic HTML structure, headings, links, ARIA roles, and duration regexes.
 *   - Zero brittle/obfuscated CSS class selectors.
 *   - Zero credential, cookie, localStorage, password, OTP, or auth token access.
 */
(function () {
  'use strict';

  const extApi = globalThis.browser || globalThis.chrome;
  if (globalThis.__GCC_PW_EXTRACTOR_LOADED__) {
    return;
  }
  globalThis.__GCC_PW_EXTRACTOR_LOADED__ = true;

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
    'OPTION',
    'IFRAME',
    'CANVAS',
  ]);

  const SENSITIVE_ATTR_RE = /password|passwd|otp|pin|token|auth|secret|email|phone|mobile|credential|credit|card/i;

  const DURATION_HMS_RE = /\b(\d{1,2}):([0-5]\d):([0-5]\d)\b/;
  const DURATION_HM_RE = /\b(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours)\s*(?:(\d{1,2})\s*(?:m|min|mins|minute|minutes))?\b/i;
  const DURATION_M_RE = /\b(\d{1,3})\s*(?:m|min|mins|minute|minutes)\b/i;
  const DURATION_MS_RE = /(?:^|[\s(\[|·•-])(\d{1,3}):([0-5]\d)(?=$|[\s)\]|·•-])/;
  const CLOCK_TIME_GUARD_RE = /\b(?:am|pm|ist|utc|gmt)\b|\b(?:at|@)\s*\d{1,2}:\d{2}/i;

  const DPP_CUE_RE = /\b(?:dpp|daily\s*practice(?:\s*problem)?s?|practice\s*sheet|quiz|assignment|worksheet)\b/i;
  const NOTES_CUE_RE = /\b(?:notes?|class\s*notes?|lecture\s*notes?|handwritten|annotation|annotated|slides?|pdf|handout|material|formula\s*sheet)\b/i;
  const CHAPTER_CUE_RE = /\b(?:chapter|unit|module|topic|section|week|part)\s*(?:\d+|[ivx]+)?\b/i;
  const LECTURE_CUE_RE = /\b(?:lecture|lec|class|session|video|lesson|part)\s*#?\d*\b/i;
  const COMPLETED_CUE_RE = /\b(?:completed|watched|done|finished|100\s*%)\b/i;
  const QUESTION_COUNT_RE = /\b(\d{1,3})\s*(?:q|qs|ques|questions?)\b/i;

  const NOISE_TITLE_RE = /^(?:watch(?:\s*now)?|play|resume|start|download|view|open|preview|share|like|bookmark|locked|upcoming|live|recorded|pdf|notes?|dpp|quiz|completed|watched|all|more|less|back|next|previous|close|menu|home|batches?|study|khazana|test\s*series|store|notifications?|profile|login|sign\s*in|logout|verify|otp)$/i;

  function normText(value) {
    return String(value || '')
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function isSafeElement(el) {
    if (!el || el.nodeType !== 1) return false;
    if (SKIP_TAGS.has(el.tagName)) return false;
    if (el.hidden || el.getAttribute('aria-hidden') === 'true') return false;
    const typeAttr = el.getAttribute('type') || '';
    const nameAttr = el.getAttribute('name') || '';
    const autoAttr = el.getAttribute('autocomplete') || '';
    if (
      SENSITIVE_ATTR_RE.test(typeAttr) ||
      SENSITIVE_ATTR_RE.test(nameAttr) ||
      SENSITIVE_ATTR_RE.test(autoAttr)
    ) {
      return false;
    }
    if (el.closest('form, [role="dialog"][aria-label*="login" i], [role="dialog"][aria-label*="sign" i]')) {
      return false;
    }
    try {
      const style = globalThis.getComputedStyle ? globalThis.getComputedStyle(el) : null;
      if (style && (style.display === 'none' || style.visibility === 'hidden')) {
        return false;
      }
    } catch (_) {
      // Ignore style read issues in restricted contexts.
    }
    return true;
  }

  function parseDuration(text) {
    const clean = normText(text);
    if (!clean) return null;

    // 1. HH:MM:SS (e.g. 01:35:00)
    const hms = clean.match(DURATION_HMS_RE);
    if (hms) {
      const hours = parseInt(hms[1], 10);
      const mins = parseInt(hms[2], 10);
      const secs = parseInt(hms[3], 10);
      const total = hours * 60 + mins + Math.round(secs / 60);
      if (total >= 1 && total <= 720) {
        return { minutes: total, raw: hms[0] };
      }
    }

    // 2. Xh Ym / 1.5 hrs (e.g. 1h 35m, 2 hr 10 min, 1.5h)
    const hm = clean.match(DURATION_HM_RE);
    if (hm) {
      const hours = parseFloat(hm[1]);
      const mins = hm[2] ? parseInt(hm[2], 10) : 0;
      const total = Math.round(hours * 60 + mins);
      if (total >= 5 && total <= 720) {
        return { minutes: total, raw: hm[0].trim() };
      }
    }

    // 3. Xm / 95 mins
    const m = clean.match(DURATION_M_RE);
    if (m) {
      const total = parseInt(m[1], 10);
      if (total >= 5 && total <= 600) {
        return { minutes: total, raw: m[0].trim() };
      }
    }

    // 4. MM:SS (e.g. 45:20 or 95:00) — guard against wall-clock times (e.g. 10:30 AM)
    if (!CLOCK_TIME_GUARD_RE.test(clean)) {
      const ms = clean.match(DURATION_MS_RE);
      if (ms) {
        const first = parseInt(ms[1], 10);
        const second = parseInt(ms[2], 10);
        // Treat values >= 10:00 carefully so normal lecture times match while dates don't.
        if (first >= 1 && first <= 300) {
          const total = Math.max(1, first + Math.round(second / 60));
          if (total <= 600) {
            return { minutes: total, raw: `${ms[1]}:${ms[2]}` };
          }
        }
      }
    }

    return null;
  }

  function cleanTitle(raw, durationRaw) {
    let text = normText(raw);
    if (durationRaw) {
      text = text.replace(durationRaw, ' ');
    }
    text = text
      .replace(/\b(?:watch(?:\s*now)?|play(?:\s*video)?|resume|download|view\s*pdf|open\s*notes?|completed|watched|recorded|upcoming|live\s*class)\b/gi, ' ')
      .replace(/\b\d{1,2}\s*(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\s*\d{0,4}\b/gi, ' ')
      .replace(/[|•·]+/g, ' ')
      .replace(/^[\s\-–—:,;./]+|[\s\-–—:,;./]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();

    if (text.length > 160) {
      text = text.slice(0, 157).trim() + '...';
    }
    return text;
  }

  function isReasonableTitle(title) {
    if (!title || title.length < 3 || title.length > 170) return false;
    if (NOISE_TITLE_RE.test(title)) return false;
    if (/^\d+$/.test(title)) return false;
    if (/^[\d\s:./-]+$/.test(title)) return false;
    return true;
  }

  function getSafeHref(el) {
    if (!el) return undefined;
    const anchor = el.tagName === 'A' ? el : el.querySelector('a[href]');
    const rawHref = anchor ? anchor.getAttribute('href') : null;
    if (!rawHref) return undefined;
    const trimmed = rawHref.trim();
    if (!trimmed || /^javascript:/i.test(trimmed) || trimmed === '#') return undefined;
    try {
      const resolved = new URL(trimmed, globalThis.location.href);
      if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return undefined;
      // Strip query params that could carry temporary signed/auth tokens
      const sensitiveParams = ['token', 'auth', 'sig', 'signature', 'key', 'jwt', 'otp', 'session', 'expires', 'x-amz-signature', 'policy'];
      for (const param of sensitiveParams) {
        for (const k of Array.from(resolved.searchParams.keys())) {
          if (k.toLowerCase().includes(param)) {
            resolved.searchParams.delete(k);
          }
        }
      }
      return resolved.toString();
    } catch (_) {
      return undefined;
    }
  }

  function detectCompletedHint(el, text) {
    if (!el) return false;
    const ariaChecked = el.getAttribute('aria-checked');
    if (ariaChecked === 'true') return true;
    const checkbox = el.querySelector('input[type="checkbox"]:checked, [role="checkbox"][aria-checked="true"]');
    if (checkbox) return true;
    const progress = el.querySelector('progress');
    if (progress && progress.max > 0 && progress.value >= progress.max) return true;
    if (COMPLETED_CUE_RE.test(text || '')) return true;
    return false;
  }

  function detectQuestionCount(text) {
    const match = normText(text).match(QUESTION_COUNT_RE);
    if (!match) return undefined;
    const count = parseInt(match[1], 10);
    return count >= 1 && count <= 500 ? count : undefined;
  }

  function extractSubjectAndBatch() {
    const titleParts = normText(document.title)
      .split(/\s*[|\-–—:]\s*/)
      .map((s) => s.trim())
      .filter((s) => s && !/^(?:physics\s*wallah|pw(?:\.live)?|study|batch(?:es)?|dashboard|home)$/i.test(s));

    const headings = Array.from(document.querySelectorAll('h1, [role="heading"][aria-level="1"], h2'))
      .filter(isSafeElement)
      .map((el) => normText(el.textContent))
      .filter((t) => isReasonableTitle(t) && t.length <= 100);

    // Inspect breadcrumbs via semantic nav[aria-label*="breadcrumb" i]
    const breadcrumbs = [];
    const bcNav = document.querySelector('nav[aria-label*="breadcrumb" i], [aria-label*="breadcrumb" i]');
    if (bcNav && isSafeElement(bcNav)) {
      const items = bcNav.querySelectorAll('a, li, span');
      for (const item of items) {
        const t = normText(item.textContent);
        if (t && t.length >= 2 && t.length <= 80 && !/^(?:home|batches?|study|pw)$/i.test(t) && !breadcrumbs.includes(t)) {
          breadcrumbs.push(t);
        }
      }
    }

    let subjectName = '';
    let batchName = '';

    if (headings.length > 0) {
      subjectName = headings[0];
    } else if (breadcrumbs.length > 0) {
      subjectName = breadcrumbs[breadcrumbs.length - 1];
    } else if (titleParts.length > 0) {
      subjectName = titleParts[0];
    } else {
      subjectName = 'PW Imported Subject';
    }

    if (breadcrumbs.length >= 2) {
      batchName = breadcrumbs[0];
    } else if (titleParts.length >= 2) {
      const candidate = titleParts.find((p) => p !== subjectName && /gate|batch|parakram|shreshth|vijay|foundation|202\d/i.test(p));
      if (candidate) batchName = candidate;
    }

    // If heading looks like a generic batch title and a second heading looks like a subject, swap smartly
    if (headings.length >= 2 && /gate\s*202\d|batch|parakram|shreshth|vijay/i.test(headings[0]) && !/batch|gate\s*202\d/i.test(headings[1])) {
      batchName = batchName || headings[0];
      subjectName = headings[1];
    }

    return {
      subjectName: cleanTitle(subjectName, null) || 'PW Imported Subject',
      batchName: batchName ? cleanTitle(batchName, null) : undefined,
    };
  }

  function findHeadingRank(el) {
    const tag = el.tagName;
    if (/^H[1-6]$/.test(tag)) return parseInt(tag[1], 10);
    if (el.getAttribute('role') === 'heading') {
      const level = parseInt(el.getAttribute('aria-level') || '2', 10);
      return Number.isFinite(level) ? level : 2;
    }
    if (tag === 'SUMMARY') return 3;
    return 99;
  }

  function findNearestHeadingText(el) {
    // Check inside an enclosing section / details / article first
    const section = el.closest('details, section, article, [role="region"]');
    if (section && isSafeElement(section)) {
      const heading = section.querySelector('summary, h1, h2, h3, h4, h5, h6, [role="heading"]');
      if (heading && isSafeElement(heading) && !heading.contains(el)) {
        const text = cleanTitle(heading.textContent, null);
        if (isReasonableTitle(text) && text.length <= 100) return text;
      }
    }

    // Walk backward through preceding siblings to find the closest semantic heading
    let cur = el;
    for (let depth = 0; depth < 4 && cur; depth++) {
      let prev = cur.previousElementSibling;
      let steps = 0;
      while (prev && steps < 12) {
        if (isSafeElement(prev)) {
          if (findHeadingRank(prev) <= 6) {
            const text = cleanTitle(prev.textContent, null);
            if (isReasonableTitle(text) && text.length <= 100) return text;
          }
          const nestedHeading = prev.querySelector('h2, h3, h4, h5, summary, [role="heading"]');
          if (nestedHeading && isSafeElement(nestedHeading)) {
            const text = cleanTitle(nestedHeading.textContent, null);
            if (isReasonableTitle(text) && text.length <= 100) return text;
          }
        }
        prev = prev.previousElementSibling;
        steps++;
      }
      cur = cur.parentElement;
    }

    return '';
  }

  function extractFromNodeList(root, chapterTitleFallback) {
    const lectures = [];
    const dpps = [];
    const notes = [];

    const rowCandidates = Array.from(
      root.querySelectorAll('li, tr, article, [role="listitem"], [role="row"], a[href], button')
    ).filter(isSafeElement);

    for (const el of rowCandidates) {
      const text = normText(el.textContent);
      if (!text || text.length < 4 || text.length > 420) continue;

      // Avoid giant container rows that swallow many nested items
      const nestedRows = el.querySelectorAll('li, tr, [role="listitem"], [role="row"]').length;
      if (nestedRows > 2) continue;

      const href = getSafeHref(el);
      const isPdf = Boolean(href && /\.pdf(?:$|\?)/i.test(href));
      const isDpp = DPP_CUE_RE.test(text);
      const isNotes = NOTES_CUE_RE.test(text) || isPdf;
      const duration = parseDuration(text);
      const hasLectureCue = LECTURE_CUE_RE.test(text);

      // Extract DPP items
      if (isDpp && !duration) {
        const title = cleanTitle(text, null);
        if (isReasonableTitle(title)) {
          dpps.push({
            title,
            url: href,
            chapterTag: chapterTitleFallback || findNearestHeadingText(el) || undefined,
            questionCount: detectQuestionCount(text),
            completed: detectCompletedHint(el, text),
            notes: href,
          });
        }
        continue;
      }

      // Extract notes/PDF items
      if (isNotes && !duration && !hasLectureCue) {
        const title = cleanTitle(text, null);
        if (isReasonableTitle(title)) {
          notes.push({
            title,
            url: href,
            chapterHint: chapterTitleFallback || findNearestHeadingText(el) || undefined,
          });
        }
        continue;
      }

      // Extract lectures (must have duration OR strong lecture cue)
      if (duration || (hasLectureCue && !isDpp && !isNotes)) {
        const title = cleanTitle(text, duration ? duration.raw : null);
        if (!isReasonableTitle(title)) continue;

        let notesUrl;
        const noteLinks = el.querySelectorAll('a[href]');
        for (const a of noteLinks) {
          const lt = normText(a.textContent);
          const lh = getSafeHref(a);
          if (lh && (NOTES_CUE_RE.test(lt) || /\.pdf(?:$|\?)/i.test(lh))) {
            notesUrl = lh;
            break;
          }
        }

        lectures.push({
          title,
          durationMinutes: duration ? duration.minutes : undefined,
          durationText: duration ? duration.raw : undefined,
          url: href && href !== notesUrl ? href : undefined,
          notesUrl,
          chapterTag: chapterTitleFallback || findNearestHeadingText(el) || undefined,
          completed: detectCompletedHint(el, text),
        });

        // If a lecture row explicitly contains a DPP link/mention, also capture DPP reference
        if (isDpp) {
          dpps.push({
            title: cleanTitle(`${title} DPP`, null),
            url: href,
            chapterTag: chapterTitleFallback || findNearestHeadingText(el) || undefined,
            questionCount: detectQuestionCount(text),
            completed: detectCompletedHint(el, text),
            notes: href,
          });
        }
      }
    }

    return { lectures, dpps, notes };
  }

  // Strategy 1: Structured sections (<details>, <section>, <article>, [role="region"])
  function strategyStructuredSections() {
    const containers = Array.from(
      document.querySelectorAll('details, section, article, [role="region"]')
    ).filter(isSafeElement);

    const chaptersMap = new Map();
    const allDpps = [];
    const allNotes = [];

    for (const container of containers) {
      // Skip root wrapper containers holding dozens of sub-sections
      if (container.querySelectorAll('details, section, [role="region"]').length > 3) continue;

      const headingEl = container.querySelector('summary, h2, h3, h4, h5, [role="heading"]');
      const chapterTitle = headingEl && isSafeElement(headingEl)
        ? cleanTitle(headingEl.textContent, null)
        : '';

      const extracted = extractFromNodeList(container, isReasonableTitle(chapterTitle) ? chapterTitle : '');
      allDpps.push(...extracted.dpps);
      allNotes.push(...extracted.notes);

      for (const lec of extracted.lectures) {
        const chName = lec.chapterTag || (isReasonableTitle(chapterTitle) ? chapterTitle : 'General Lectures');
        if (!chaptersMap.has(chName)) chaptersMap.set(chName, []);
        chaptersMap.get(chName).push(lec);
      }
    }

    return { chaptersMap, dpps: allDpps, notes: allNotes };
  }

  // Strategy 2: Semantic Heading Walk across main/body
  function strategyHeadingWalk() {
    const root = document.querySelector('main, [role="main"]') || document.body;
    const chaptersMap = new Map();
    const allDpps = [];
    const allNotes = [];
    if (!root) return { chaptersMap, dpps: allDpps, notes: allNotes };

    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
    let currentChapter = 'General Lectures';
    let node;

    while ((node = walker.nextNode())) {
      if (!isSafeElement(node)) continue;
      const rank = findHeadingRank(node);
      if (rank >= 2 && rank <= 5) {
        const candidate = cleanTitle(node.textContent, null);
        if (
          isReasonableTitle(candidate) &&
          candidate.length <= 100 &&
          (CHAPTER_CUE_RE.test(candidate) || !parseDuration(candidate))
        ) {
          currentChapter = candidate;
        }
        continue;
      }

      if (node.tagName === 'A' || node.tagName === 'LI' || node.tagName === 'TR' || node.getAttribute('role') === 'listitem') {
        const nested = node.querySelectorAll('li, tr, [role="listitem"]').length;
        if (nested > 1) continue;
        const text = normText(node.textContent);
        if (!text || text.length < 4 || text.length > 380) continue;

        const duration = parseDuration(text);
        const href = getSafeHref(node);
        const isPdf = Boolean(href && /\.pdf(?:$|\?)/i.test(href));
        const isDpp = DPP_CUE_RE.test(text);
        const isNotes = NOTES_CUE_RE.test(text) || isPdf;

        if (isDpp && !duration) {
          const title = cleanTitle(text, null);
          if (isReasonableTitle(title)) {
            allDpps.push({
              title,
              url: href,
              chapterTag: currentChapter,
              questionCount: detectQuestionCount(text),
              completed: detectCompletedHint(node, text),
              notes: href,
            });
          }
        } else if (isNotes && !duration && !LECTURE_CUE_RE.test(text)) {
          const title = cleanTitle(text, null);
          if (isReasonableTitle(title)) {
            allNotes.push({ title, url: href, chapterTag: currentChapter });
          }
        } else if (duration || LECTURE_CUE_RE.test(text)) {
          const title = cleanTitle(text, duration ? duration.raw : null);
          if (isReasonableTitle(title)) {
            if (!chaptersMap.has(currentChapter)) chaptersMap.set(currentChapter, []);
            chaptersMap.get(currentChapter).push({
              title,
              durationMinutes: duration ? duration.minutes : undefined,
              durationText: duration ? duration.raw : undefined,
              url: href,
              chapterTag: currentChapter,
              completed: detectCompletedHint(node, text),
            });
          }
        }
      }
    }

    return { chaptersMap, dpps: allDpps, notes: allNotes };
  }

  // Strategy 3: Duration-anchored fallback (works even on div-soup SPAs)
  function strategyDurationAnchored() {
    const root = document.querySelector('main, [role="main"]') || document.body;
    const chaptersMap = new Map();
    if (!root) return { chaptersMap, dpps: [], notes: [] };

    const candidates = Array.from(root.querySelectorAll('div, p, span, li, a, button')).filter(isSafeElement);
    const seenRowEls = new Set();

    for (const el of candidates) {
      // Check leaf-ish nodes containing duration tokens
      if (el.children.length > 3) continue;
      const ownText = normText(el.textContent);
      if (!ownText || ownText.length > 100) continue;

      const duration = parseDuration(ownText);
      if (!duration) continue;

      // Ascend to the tightest semantic row container holding both title and duration
      let row = el;
      for (let up = 0; up < 4 && row.parentElement && row.parentElement !== root; up++) {
        const parentText = normText(row.parentElement.textContent);
        if (parentText.length >= ownText.length + 6 && parentText.length <= 280) {
          row = row.parentElement;
          const durMatches = (parentText.match(/\b(?:\d{1,2}:[0-5]\d(?::[0-5]\d)?|\d+(?:\.\d+)?\s*(?:h|hr|hrs|hour|hours|m|min|mins|minute|minutes))\b/gi) || []).length;
          if (durMatches > 2) {
            row = el;
            break;
          }
          if (row.tagName === 'LI' || row.tagName === 'A' || row.tagName === 'TR' || row.tagName === 'ARTICLE') {
            break;
          }
        } else {
          break;
        }
      }

      if (seenRowEls.has(row)) continue;
      seenRowEls.add(row);

      const rowText = normText(row.textContent);
      const title = cleanTitle(rowText, duration.raw);
      if (!isReasonableTitle(title)) continue;

      const chName = findNearestHeadingText(row) || 'General Lectures';
      if (!chaptersMap.has(chName)) chaptersMap.set(chName, []);
      chaptersMap.get(chName).push({
        title,
        durationMinutes: duration.minutes,
        durationText: duration.raw,
        url: getSafeHref(row),
        chapterTag: chName,
        completed: detectCompletedHint(row, rowText),
      });
    }

    return { chaptersMap, dpps: [], notes: [] };
  }

  // Strategy 4: Global subject-level DPP & Notes link sweep
  function sweepDppsAndNotes() {
    const dpps = [];
    const notes = [];
    const root = document.querySelector('main, [role="main"]') || document.body;
    if (!root) return { dpps, notes };

    const items = Array.from(root.querySelectorAll('a[href], button, [role="link"]')).filter(isSafeElement);
    for (const el of items) {
      const text = normText(el.textContent || el.getAttribute('aria-label') || '');
      const href = getSafeHref(el);
      const isPdf = Boolean(href && /\.pdf(?:$|\?)/i.test(href));
      const haystack = `${text} ${href || ''}`;

      if (!text && !isPdf) continue;
      if (text.length > 220) continue;

      if (DPP_CUE_RE.test(haystack)) {
        const title = cleanTitle(text || 'DPP', null);
        if (title.length >= 3) {
          dpps.push({
            title,
            url: href,
            chapterTag: findNearestHeadingText(el) || undefined,
            questionCount: detectQuestionCount(text),
            completed: detectCompletedHint(el, text),
            notes: href,
          });
        }
      } else if (NOTES_CUE_RE.test(haystack) || isPdf) {
        const title = cleanTitle(text || (isPdf ? 'Class Notes PDF' : 'Notes'), null);
        if (title.length >= 3) {
          notes.push({
            title,
            url: href,
            chapterTag: findNearestHeadingText(el) || undefined,
          });
        }
      }
    }

    return { dpps, notes };
  }

  function dedupeLectures(list) {
    const seen = new Set();
    const out = [];
    for (const lec of list) {
      const key = `${normText(lec.title).toLowerCase()}|${lec.durationMinutes || 0}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        title: lec.title,
        order: out.length + 1,
        durationMinutes: lec.durationMinutes,
        durationText: lec.durationText,
        url: lec.url,
        notesUrl: lec.notesUrl,
        completed: Boolean(lec.completed),
      });
    }
    return out;
  }

  function dedupeResources(list, includeQuestionCount) {
    const seen = new Set();
    const out = [];
    for (const item of list) {
      const key = `${normText(item.title).toLowerCase()}|${(item.url || '').toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const entry = {
        title: item.title,
        url: item.url,
        chapterTag: item.chapterTag,
      };
      if (includeQuestionCount) {
        if (item.questionCount) entry.questionCount = item.questionCount;
        entry.completed = Boolean(item.completed);
        if (item.notes) entry.notes = item.notes;
      }
      out.push(entry);
    }
    return out;
  }

  function countLectures(chaptersMap) {
    let total = 0;
    for (const list of chaptersMap.values()) total += list.length;
    return total;
  }

  function extractPwData() {
    const warnings = [];
    const { subjectName, batchName } = extractSubjectAndBatch();

    const s1 = strategyStructuredSections();
    const s2 = strategyHeadingWalk();
    const s3 = strategyDurationAnchored();
    const s4 = sweepDppsAndNotes();

    const candidates = [
      { name: 'structured-sections', data: s1, count: countLectures(s1.chaptersMap) },
      { name: 'heading-walk', data: s2, count: countLectures(s2.chaptersMap) },
      { name: 'duration-anchored', data: s3, count: countLectures(s3.chaptersMap) },
    ];

    candidates.sort((a, b) => b.count - a.count);
    const best = candidates[0];

    const chapters = [];
    let totalLectureMinutes = 0;
    let totalLectures = 0;

    for (const [title, rawLectures] of best.data.chaptersMap.entries()) {
      const lectures = dedupeLectures(rawLectures);
      if (lectures.length === 0) continue;
      for (const lec of lectures) {
        totalLectures += 1;
        totalLectureMinutes += lec.durationMinutes || 0;
      }
      chapters.push({
        title: cleanTitle(title, null) || 'General Lectures',
        lectures,
      });
    }

    const dpps = dedupeResources([...best.data.dpps, ...s1.dpps, ...s2.dpps, ...s4.dpps], true);
    const notes = dedupeResources([...best.data.notes, ...s1.notes, ...s2.notes, ...s4.notes], false);

    if (totalLectures === 0 && dpps.length === 0 && notes.length === 0) {
      warnings.push(
        'No visible lectures, durations, DPPs, or notes were detected. Expand chapter accordions or navigate to a specific subject/lecture list page on pw.live and try again.'
      );
    }

    const subject = {
      name: subjectName,
      batch: batchName,
      chapters,
      dpps,
      notes,
    };

    const nowIso = new Date().toISOString();
    return {
      source: 'pw.live',
      capturedAt: nowIso,
      extractedAt: nowIso,
      url: globalThis.location.href,
      pageTitle: normText(document.title),
      strategy: best.count > 0 ? best.name : 'resources-only',
      subjects: [subject],
      stats: {
        subjects: 1,
        chapters: chapters.length,
        lectures: totalLectures,
        totalLectureMinutes,
        dpps: dpps.length,
        notes: notes.length,
      },
      warnings,
    };
  }

  globalThis.__GCC_EXTRACT_PW__ = extractPwData;

  if (extApi && extApi.runtime && extApi.runtime.onMessage) {
    extApi.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (!message || typeof message !== 'object') return false;
      if (message.type === 'GCC_PING') {
        sendResponse({ ok: true, extractor: 'pw', host: globalThis.location.hostname });
        return false;
      }
      if (message.type === 'GCC_EXTRACT_PW') {
        try {
          const payload = extractPwData();
          sendResponse({ ok: true, payload });
        } catch (err) {
          sendResponse({
            ok: false,
            error: err && err.message ? err.message : 'Failed to extract PW data',
          });
        }
        return false;
      }
      return false;
    });
  }
})();
