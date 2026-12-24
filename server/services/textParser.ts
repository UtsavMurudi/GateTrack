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

    // Pattern 1: "OS: 42/120 PYQs" or "Operating Systems | 42 / 120"
    const pyqSlash = rawLine.match(
      /^([A-Za-z][A-Za-z0-9\s&()\-]{1,40}?)[\s:|,\-–—]+(\d{1,4})\s*\/\s*(\d{1,4})(?:\s*(?:pyqs?|questions?|qs?))?/i,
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
