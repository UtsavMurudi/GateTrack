import type { IncomingGateGrindSubject, ParsedTextResult } from '../types.js';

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

function isHeaderRow(cells: string[]): boolean {
  const joined = cells.join(' ').toLowerCase();
  return /(subject|name|topic)/.test(joined) && /(pyq|solved|target|total)/.test(joined);
}

/**
 * Smart parser for pasted GATE Grind PYQ counts, markdown tables, TSV, or CSV.
 * Accepts lines like "OS: 42/180 PYQs", "Operating Systems | 42 / 180", or "DBMS, 45, 150".
 */
export function parsePastedText(
  rawText: string,
  options?: { defaultSubjectName?: string },
): ParsedTextResult {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !/^[-|:\s]+$/.test(l));

  let subjectName = options?.defaultSubjectName?.trim() || undefined;
  const pyqEntries: IncomingGateGrindSubject[] = [];
  const warnings: string[] = [];

  for (const rawLine of lines) {
    const subjHeader = rawLine.match(/^subject\s*[:=-]\s*(.+)$/i);
    if (subjHeader) {
      subjectName = subjHeader[1].trim();
      continue;
    }

    const cells = splitRow(rawLine);
    if (cells.length === 0) continue;
    if (cells.length >= 2 && isHeaderRow(cells)) continue;

    // Pattern 1: "OS: 42/120 PYQs", "C: 42/120", or "Operating Systems | 42 / 120"
    const pyqSlash = rawLine.match(
      /^([A-Za-z][A-Za-z0-9\s&()\-]{0,40}?)[\s:|,\-–—]+(\d{1,4})\s*\/\s*(\d{1,4})(?:\s*(?:pyqs?|questions?|qs?))?/i,
    );
    if (pyqSlash) {
      pyqEntries.push({
        name: pyqSlash[1].trim(),
        pyqSolved: Number(pyqSlash[2]),
        pyqTarget: Number(pyqSlash[3]),
      });
      continue;
    }

    // Pattern 2: free-text mentioning PYQ/questions
    if (/\bpyq/i.test(rawLine)) {
      const slashMatch = rawLine.match(/(\d+)\s*\/\s*(\d+)/);
      const ofMatch = !slashMatch ? rawLine.match(/(\d+)\s*(?:out\s+of|of)\s*(\d+)/i) : null;
      const beforePyqMatch =
        !slashMatch && !ofMatch ? rawLine.match(/(\d+)\s*(?:pyqs?|questions?|qs?)\b/i) : null;
      const afterPyqMatch =
        !slashMatch && !ofMatch && !beforePyqMatch
          ? rawLine.match(/\bpyqs?\b(?:\s*(?:solved|done|completed|count|total))?\s*[:=\-–—]?\s*(\d+)/i)
          : null;

      let pyqSolved: number | undefined;
      let pyqTarget: number | undefined;
      let matchedSpan = '';
      if (slashMatch) {
        pyqSolved = Number(slashMatch[1]);
        pyqTarget = Number(slashMatch[2]);
        matchedSpan = slashMatch[0];
      } else if (ofMatch) {
        pyqSolved = Number(ofMatch[1]);
        pyqTarget = Number(ofMatch[2]);
        matchedSpan = ofMatch[0];
      } else if (beforePyqMatch) {
        pyqSolved = Number(beforePyqMatch[1]);
        matchedSpan = beforePyqMatch[0];
      } else if (afterPyqMatch) {
        pyqSolved = Number(afterPyqMatch[1]);
        matchedSpan = afterPyqMatch[0];
      }

      if (pyqSolved !== undefined) {
        const namePart = rawLine
          .replace(matchedSpan, ' ')
          .replace(/\bpyqs?\b/gi, ' ')
          .replace(/[:|,\-–—()]+/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();
        const entry: IncomingGateGrindSubject = {
          name: namePart || subjectName || 'General',
          pyqSolved,
        };
        if (pyqTarget !== undefined) entry.pyqTarget = pyqTarget;
        pyqEntries.push(entry);
        continue;
      }
    }

    // Pattern 3: CSV/TSV 3-column numeric rows e.g. "DBMS, 45, 150"
    if (
      cells.length >= 3 &&
      /^[A-Za-z]/.test(cells[0]) &&
      /^\d+$/.test(cells[1]) &&
      /^\d+$/.test(cells[2])
    ) {
      pyqEntries.push({
        name: cells[0].trim(),
        pyqSolved: Number(cells[1]),
        pyqTarget: Number(cells[2]),
      });
      continue;
    }

    warnings.push(`Ignored unrecognized line: "${rawLine.slice(0, 80)}"`);
  }

  return {
    detectedKind: 'gategrind',
    subjectName,
    pyqEntries,
    warnings,
    gateGrindPayload: {
      source: 'paste-parser',
      capturedAt: new Date().toISOString(),
      subjects: pyqEntries,
    },
  };
}
