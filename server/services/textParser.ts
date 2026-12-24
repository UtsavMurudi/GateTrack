import type {
  IncomingGateGrindSubject,
  IncomingPwDpp,
  IncomingPwLecture,
  ParsedTextResult,
} from '../types.js';

/**
 * Parses common duration formats into integer minutes:
 *  - "1h 35m", "2 hrs 10 min", "1h", "95m", "45 mins"
 *  - "01:35:00", "1:35:20", "01:35" (hh:mm or hh:mm:ss)
 *  - plain numeric value when explicitly asked
 */
export function parseDurationMinutes(input: string | number | undefined): number | undefined {
  if (typeof input === 'number' && Number.isFinite(input) && input > 0) {
    return Math.round(input);
  }
  if (typeof input !== 'string') return undefined;
  const text = input.trim();
  if (!text) return undefined;

  // 01:35:00 or 1:35:20 (hh:mm:ss)
  const hms = text.match(/\b(\d{1,2}):(\d{1,2}):(\d{1,2})\b/);
  if (hms) {
    const h = Number(hms[1]);
    const m = Number(hms[2]);
    const s = Number(hms[3]);
    const total = h * 60 + m + (s >= 30 ? 1 : 0);
    return total > 0 ? total : undefined;
  }

  // 1h 35m / 2 hr 5 mins / 1h / 95m
  const hrMatch = text.match(/\b(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours)\b/i);
  const minMatch = text.match(/\b(\d+(?:\.\d+)?)\s*(?:m|min|mins|minute|minutes)\b/i);
  if (hrMatch || minMatch) {
    const h = hrMatch ? Number(hrMatch[1]) : 0;
    const m = minMatch ? Number(minMatch[1]) : 0;
    const total = Math.round(h * 60 + m);
    return total > 0 ? total : undefined;
  }

  // 01:35 (hh:mm)
  const hm = text.match(/\b(\d{1,2}):(\d{2})\b/);
  if (hm) {
    const h = Number(hm[1]);
    const m = Number(hm[2]);
    const total = h * 60 + m;
    return total > 0 ? total : undefined;
  }

  // Plain digits only (assumed minutes)
  if (/^\d{1,4}$/.test(text)) {
    const n = Number(text);
    return n > 0 && n <= 720 ? n : undefined;
  }

  return undefined;
}

function splitRow(line: string): string[] {
  if (line.includes('\t')) return line.split('\t').map((c) => c.trim());
  if (line.includes('|')) {
    return line
      .split('|')
      .map((c) => c.trim())
      .filter((c) => c.length > 0 && !/^-+$/.test(c));
  }
  if (line.includes(',')) {
    const cells: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (ch === ',' && !inQuotes) {
        cells.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    cells.push(current.trim());
    return cells;
  }
  return [line.trim()];
}

function stripDurationToken(text: string): string {
  return text
    .replace(/\(\s*(?:\d{1,2}:\d{1,2}(?::\d{1,2})?|\d+(?:\.\d+)?\s*(?:h|hr|hrs|hour|hours)(?:\s*\d+\s*(?:m|min|mins|minute|minutes))?|\d+\s*(?:m|min|mins|minute|minutes))\s*\)/gi, '')
    .replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g, '')
    .replace(/\b\d+(?:\.\d+)?\s*(?:h|hr|hrs|hour|hours)\s*(?:\d+\s*(?:m|min|mins|minute|minutes))?\b/gi, '')
    .replace(/\b\d+\s*(?:m|min|mins|minute|minutes)\b/gi, '')
    .replace(/[\s|,\-–—]+$/g, '')
    .replace(/^[\s|,\-–—]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function isHeaderRow(cells: string[]): boolean {
  const joined = cells.join(' ').toLowerCase();
  return (
    /(title|lecture|topic|chapter)/.test(joined) &&
    /(duration|length|time|min|status|pyq|solved|target)/.test(joined)
  );
}

/**
 * Smart parser for pasted text, markdown tables, TSV, or CSV containing
 * PW lectures, durations (1h 35m / 95m / 01:35:00), DPPs, and PYQ counts.
 */
export function parsePastedText(
  rawText: string,
  options?: { defaultSubjectName?: string; defaultChapterTitle?: string },
): ParsedTextResult {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !/^[-|:\s]+$/.test(l));

  let subjectName = options?.defaultSubjectName?.trim() || undefined;
  const chapterTitle = options?.defaultChapterTitle?.trim() || 'Imported Chapter';
  const lectures: IncomingPwLecture[] = [];
  const dpps: IncomingPwDpp[] = [];
  const pyqEntries: IncomingGateGrindSubject[] = [];
  const warnings: string[] = [];

  for (const rawLine of lines) {
    // Check explicit subject header like "Subject: Operating Systems"
    const subjHeader = rawLine.match(/^subject\s*[:=-]\s*(.+)$/i);
    if (subjHeader) {
      subjectName = subjHeader[1].trim();
      continue;
    }

    const cells = splitRow(rawLine);
    if (cells.length === 0) continue;
    if (cells.length >= 2 && isHeaderRow(cells)) continue;

    const lower = rawLine.toLowerCase();

    // 1. PYQ entry pattern: "OS: 42/120 PYQs" or "Operating Systems | 42 / 120" or CSV "OS, 42, 120"
    const pyqSlash = rawLine.match(
      /^([A-Za-z][A-Za-z0-9\s&()\-]{1,40}?)[\s:|,\-–—]+(\d{1,4})\s*\/\s*(\d{1,4})(?:\s*(?:pyqs?|questions?|qs?))?/i,
    );
    if (pyqSlash && !/\bdpp\b/i.test(lower) && !/\b(?:lec|lecture)\b/i.test(lower)) {
      pyqEntries.push({
        name: pyqSlash[1].trim(),
        pyqSolved: Number(pyqSlash[2]),
        pyqTarget: Number(pyqSlash[3]),
      });
      continue;
    }

    if (/\bpyq/i.test(lower)) {
      const nums = rawLine.match(/\d+/g)?.map(Number) ?? [];
      const namePart = rawLine
        .replace(/pyqs?/gi, '')
        .replace(/\d+\s*\/\s*\d+/g, '')
        .replace(/\d+/g, '')
        .replace(/[:|,\-–—()]+/g, ' ')
        .trim();
      if (nums.length >= 1) {
        pyqEntries.push({
          name: namePart || subjectName || 'General',
          pyqSolved: nums[0],
          pyqTarget: nums[1],
        });
        continue;
      }
    }

    // CSV/TSV 3-column numeric PYQ rows e.g. "DBMS, 45, 150"
    if (
      cells.length >= 3 &&
      /^[A-Za-z]/.test(cells[0]) &&
      /^\d+$/.test(cells[1]) &&
      /^\d+$/.test(cells[2]) &&
      !/\bdpp\b/i.test(cells[0]) &&
      !/\b(?:lec|lecture)\b/i.test(cells[0])
    ) {
      pyqEntries.push({
        name: cells[0].trim(),
        pyqSolved: Number(cells[1]),
        pyqTarget: Number(cells[2]),
      });
      continue;
    }

    // 2. DPP line detection
    if (/\bdpp\b/i.test(lower)) {
      const qMatch = rawLine.match(/(\d{1,3})\s*(?:q|qs|questions?)\b/i);
      const dur = parseDurationMinutes(rawLine);
      const done = /\b(done|completed|solved|\[x\]|✓|✔)\b/i.test(lower);
      const title =
        cells.length >= 2
          ? cells[0].replace(/\[x\]|\[ \]/gi, '').trim()
          : stripDurationToken(rawLine)
              .replace(/\(\s*\d{1,3}\s*(?:q|qs|questions?)\s*\)/gi, '')
              .replace(/\b(done|completed|solved|pending)\b/gi, '')
              .replace(/\[x\]|\[ \]|✓|✔/gi, '')
              .trim();
      dpps.push({
        title: title || `DPP ${String(dpps.length + 1).padStart(2, '0')}`,
        questionCount: qMatch ? Number(qMatch[1]) : undefined,
        estimatedMinutes: dur ?? 45,
        completed: done || undefined,
      });
      continue;
    }

    // 3. Lecture row (tabular or free-text)
    if (cells.length >= 2) {
      let title = cells[0].trim();
      let durationMinutes: number | undefined;
      let completed: boolean | undefined;
      let notesUrl: string | undefined;
      let metaStartIdx = 1;

      const isStatusCell = (c: string) =>
        /^(?:done|completed|watched|yes|true|pending|todo|no|false)$/i.test(c.trim());
      const cell1Dur = cells.length >= 3 ? parseDurationMinutes(cells[1]) : undefined;
      const cell2Dur = cells.length >= 3 ? parseDurationMinutes(cells[2]) : undefined;

      // 3-column pipe/table pattern: "Subject | Lecture Title | Duration" (optional status/notes in col 4+)
      if (
        rawLine.includes('|') &&
        cells.length >= 3 &&
        !/^\d{1,3}\.?$/.test(cells[0].trim()) &&
        cells[1].trim().length > 0 &&
        cell1Dur === undefined &&
        !isStatusCell(cells[1]) &&
        !/^https?:\/\//i.test(cells[1].trim()) &&
        cell2Dur !== undefined
      ) {
        if (!subjectName) subjectName = cells[0].trim();
        title = cells[1].trim();
        durationMinutes = cell2Dur;
        metaStartIdx = 3;
      } else if (/^\d{1,3}\.?$/.test(title)) {
        // If cell[0] is just an index like "01", shift title to cell[1]
        title = cells[1].trim();
        metaStartIdx = 2;
      }

      for (let i = metaStartIdx; i < cells.length; i += 1) {
        const cell = cells[i];
        if (!durationMinutes) {
          const parsed = parseDurationMinutes(cell);
          if (parsed) {
            durationMinutes = parsed;
            continue;
          }
        }
        if (/^https?:\/\//i.test(cell)) {
          notesUrl = cell;
          continue;
        }
        if (/\b(done|completed|watched|yes|true)\b/i.test(cell)) {
          completed = true;
          continue;
        }
        if (/\b(pending|todo|no|false)\b/i.test(cell)) {
          completed = false;
        }
      }

      if (title) {
        lectures.push({
          title,
          order: lectures.length + 1,
          durationMinutes: durationMinutes ?? 90,
          notesUrl,
          completed,
        });
        if (!durationMinutes) {
          warnings.push(`No duration detected for "${title}"; defaulted to 90m.`);
        }
        continue;
      }
    }

    // Free-text lecture line e.g. "Lecture 01: Process Scheduling - 1h 35m"
    const dur = parseDurationMinutes(rawLine);
    const done = /\b(done|completed|watched|\[x\]|✓|✔)\b/i.test(lower);
    const cleanTitle = stripDurationToken(rawLine)
      .replace(/\[x\]|\[ \]|✓|✔/gi, '')
      .replace(/\b(done|completed|watched|pending)\b/gi, '')
      .trim();

    if (cleanTitle) {
      lectures.push({
        title: cleanTitle,
        order: lectures.length + 1,
        durationMinutes: dur ?? 90,
        completed: done || undefined,
      });
      if (!dur) {
        warnings.push(`No duration detected for "${cleanTitle}"; defaulted to 90m.`);
      }
    }
  }

  const hasPw = lectures.length > 0 || dpps.length > 0;
  const hasGg = pyqEntries.length > 0;
  const detectedKind: ParsedTextResult['detectedKind'] =
    hasPw && hasGg ? 'mixed' : hasGg ? 'gategrind' : 'pw';

  const resolvedSubject = subjectName || 'Imported Subject';

  return {
    detectedKind,
    subjectName,
    lectures,
    dpps,
    pyqEntries,
    warnings,
    pwPayload: {
      source: 'paste-parser',
      capturedAt: new Date().toISOString(),
      subjects: hasPw
        ? [
            {
              name: resolvedSubject,
              chapters: lectures.length
                ? [{ title: chapterTitle, order: 1, lectures }]
                : [],
              dpps,
            },
          ]
        : [],
    },
    gateGrindPayload: {
      source: 'paste-parser',
      capturedAt: new Date().toISOString(),
      subjects: pyqEntries,
    },
  };
}
