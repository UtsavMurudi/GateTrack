const FORMULA_PREFIX_RE = /^[\s=+\-@]/;

/**
 * Neutralizes spreadsheet formula injection (Excel/Sheets evaluate cells starting
 * with =, +, -, @, or leading whitespace followed by formula tokens as formulas).
 */
export function sanitizeSpreadsheetCell(value: unknown): string {
  const str = String(value ?? '');
  return FORMULA_PREFIX_RE.test(str) ? `'${str}` : str;
}

export function csvCell(value: unknown): string {
  const str = sanitizeSpreadsheetCell(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}
