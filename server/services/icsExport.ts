import type { AppDatabase } from '../types.js';
import { addDays } from './spacedRepetition.js';

function escapeIcs(text: string): string {
  return String(text ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

function compactDate(iso: string): string {
  return iso.replace(/-/g, '');
}

/**
 * Generates an RFC 5545 `.ics` calendar covering upcoming timetable blocks and planned tests.
 */
export function buildTimetableIcs(db: AppDatabase, today: string): string {
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//GATE Command Center//Local Timetable//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:GATE Command Center',
  ];
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');

  // Planned tests
  for (const subj of db.subjects) {
    for (const test of subj.plannedTests ?? []) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(test.plannedDate)) continue;
      if (test.plannedDate < addDays(today, -7)) continue;
      lines.push(
        'BEGIN:VEVENT',
        `UID:gcc-test-${escapeIcs(test.id)}@local`,
        `DTSTAMP:${stamp}`,
        `DTSTART;VALUE=DATE:${compactDate(test.plannedDate)}`,
        `DTEND;VALUE=DATE:${compactDate(addDays(test.plannedDate, 1))}`,
        `SUMMARY:${escapeIcs(`[TEST] ${subj.code} · ${test.title}`)}`,
        `DESCRIPTION:${escapeIcs(`Syllabus: ${test.syllabus || 'See GCC Curriculum'}`)}`,
        'END:VEVENT',
      );
    }
  }

  // Timetable day plans (upcoming 14 days, all-day summaries or ordered slots)
  const dates = Object.keys(db.timetable)
    .filter((d) => d >= today && d <= addDays(today, 30))
    .sort();
  for (const date of dates) {
    const plan = db.timetable[date];
    const pending = plan.blocks.filter((b) => b.status !== 'completed');
    if (pending.length === 0) continue;
    const totalMin = pending.reduce((sum, b) => sum + b.plannedMinutes, 0);
    const summaryLines = pending.map(
      (b) => `• ${b.subjectCode} [${b.type.toUpperCase()}] ${b.title} (${b.plannedMinutes}m)`,
    );
    lines.push(
      'BEGIN:VEVENT',
      `UID:gcc-plan-${compactDate(date)}@local`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${compactDate(date)}`,
      `DTEND;VALUE=DATE:${compactDate(addDays(date, 1))}`,
      `SUMMARY:${escapeIcs(`GATE Study Plan (${pending.length} blocks · ${totalMin}m)`)}`,
      `DESCRIPTION:${escapeIcs(summaryLines.join('\n'))}`,
      'END:VEVENT',
    );
  }

  lines.push('END:VCALENDAR', '');
  return lines.join('\r\n');
}
