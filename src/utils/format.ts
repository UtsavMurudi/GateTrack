import type { ConfidenceLevel, EnrichedRevisionRow, ScheduledBlock } from '@shared/types';
import { diffDays, offsetToMinutes } from '@shared/services/dateUtils';
import { blockMatchesRevisionRow, normalizeText } from '@shared/services/subjectMatch';
import { isValidIsoDate } from '@shared/services/validation';

export { diffDays };

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function formatMinutes(minutes: number): string {
  const safe = Math.max(0, Math.round(minutes));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  if (h <= 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

export function getLocalTodayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export function isIsoDateInput(value: string): boolean {
  return isValidIsoDate(value);
}

export function formatDateShort(iso: string): string {
  const parts = iso.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return iso;
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export function formatUtcDateShort(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1));
  return dt.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export function formatWeekdayDateShort(iso: string): string {
  const parts = iso.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return iso;
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  return d.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

export function normalizeMatchText(value: string | undefined): string {
  return normalizeText(value ?? '');
}

export function confidenceBadgeClass(conf: 'low' | 'medium' | 'high' | undefined): string {
  if (conf === 'high') return 'badge-olive';
  if (conf === 'medium') return 'badge-amber';
  if (conf === 'low') return 'badge-red';
  return 'badge-neutral';
}

export function confidenceLabel(conf: 'low' | 'medium' | 'high' | undefined): string {
  if (conf === 'high') return 'High';
  if (conf === 'medium') return 'Med';
  if (conf === 'low') return 'Low';
  return 'New';
}

export function formatTimerShort(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

export function formatClosedTime(iso?: string): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export function formatTimeInOffset(iso: string, tzOffset = '+0530'): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso.slice(11, 16);
  const shifted = new Date(ms + offsetToMinutes(tzOffset) * 60_000);
  return `${String(shifted.getUTCHours()).padStart(2, '0')}:${String(shifted.getUTCMinutes()).padStart(2, '0')}`;
}

export function localDateTimeToUtcIso(
  dateStr: string,
  timeStr: string,
  tzOffset = '+0530',
): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr) || !/^\d{2}:\d{2}$/.test(timeStr)) return null;
  const [y, m, d] = dateStr.split('-').map(Number);
  const [hh, mm] = timeStr.split(':').map(Number);
  if (hh > 23 || mm > 59) return null;
  const utcMs = Date.UTC(y, m - 1, d, hh, mm, 0, 0) - offsetToMinutes(tzOffset) * 60_000;
  if (!Number.isFinite(utcMs)) return null;
  return new Date(utcMs).toISOString();
}

export const MAX_CUSTOM_BLOCK_MINUTES = 1440;

/**
 * Parses a custom duration string into whole minutes in [1, 1440].
 * Accepts plain minutes ("75", "75m"), hours ("1h", "1.5h"), combined ("1h 15m", "1h15m"),
 * and clock-style ("1:15", where minutes must be < 60).
 */
export function parseDurationMinutes(raw: string): number | null {
  const s = raw.trim().toLowerCase();
  if (!s) return null;

  let total: number | null = null;
  const hmColon = /^(\d{1,2}):(\d{2})$/.exec(s);
  const hmUnits = /^(?:(\d+(?:\.\d+)?)\s*h(?:ours?|rs?)?)?\s*(?:(\d+)\s*m(?:in(?:ute)?s?)?)?$/.exec(s);

  if (hmColon) {
    const h = Number(hmColon[1]);
    const m = Number(hmColon[2]);
    if (m >= 60) return null;
    total = h * 60 + m;
  } else if (/^\d+$/.test(s)) {
    total = Number(s);
  } else if (hmUnits && (hmUnits[1] !== undefined || hmUnits[2] !== undefined)) {
    const h = hmUnits[1] !== undefined ? Number(hmUnits[1]) : 0;
    const m = hmUnits[2] !== undefined ? Number(hmUnits[2]) : 0;
    total = Math.round(h * 60 + m);
  }

  if (total === null || !Number.isFinite(total)) return null;
  const rounded = Math.round(total);
  if (rounded < 1 || rounded > MAX_CUSTOM_BLOCK_MINUTES) return null;
  return rounded;
}

export function formatBlockPrimaryTime(
  block: Pick<ScheduledBlock, 'status' | 'plannedMinutes' | 'actualMinutes'>,
): string {
  if (block.status === 'completed' && block.actualMinutes !== undefined) {
    return `${block.actualMinutes}m actual`;
  }
  if (block.actualMinutes !== undefined) {
    return `${block.plannedMinutes}m · ${block.actualMinutes}m logged`;
  }
  return `${block.plannedMinutes}m`;
}

export function formatBlockDetailTime(
  block: Pick<ScheduledBlock, 'status' | 'plannedMinutes' | 'adjustedMinutes' | 'actualMinutes'>,
): string {
  if (block.status === 'completed' && block.actualMinutes !== undefined) {
    return `${block.plannedMinutes}m planned · ${block.actualMinutes}m actual (pace-adj)`;
  }
  if (block.actualMinutes !== undefined) {
    return `${block.plannedMinutes}m planned · ${block.actualMinutes}m logged · ${block.adjustedMinutes}m pace-adj`;
  }
  return `${block.plannedMinutes}m planned · ${block.adjustedMinutes}m pace-adj`;
}

export function getBrowserTimezoneOffset(): string {
  const offsetMinutes = -new Date().getTimezoneOffset();
  const sign = offsetMinutes >= 0 ? '+' : '-';
  const abs = Math.abs(offsetMinutes);
  const hh = String(Math.floor(abs / 60)).padStart(2, '0');
  const mm = String(abs % 60).padStart(2, '0');
  return `${sign}${hh}${mm}`;
}

export function formatLocalDateTime(iso?: string, fallback = 'never'): string {
  if (!iso) return fallback;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 16).replace('T', ' ');
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function confidenceBadgeMeta(conf: 'low' | 'medium' | 'high') {
  const cls = `badge ${confidenceBadgeClass(conf)}`;
  if (conf === 'low') return { cls, led: 'red' as const, label: 'Low', text: 'Low' };
  if (conf === 'medium') return { cls, led: 'amber' as const, label: 'Medium', text: 'Medium' };
  return { cls, led: 'olive' as const, label: 'High', text: 'High' };
}

export function blockBadgeClass(type: 'lecture' | 'dpp' | 'pyq' | 'revision' | 'test'): string {
  if (type === 'lecture') return 'badge badge-kind-lecture';
  if (type === 'dpp') return 'badge badge-kind-dpp';
  if (type === 'pyq') return 'badge badge-kind-pyq';
  if (type === 'test') return 'badge badge-kind-test';
  return 'badge badge-kind-revision';
}

export function blockStatusTone(
  type: 'lecture' | 'dpp' | 'pyq' | 'revision' | 'test',
  done: boolean,
): 'olive' | 'amber' | 'cobalt' | 'red' {
  if (done) return 'olive';
  if (type === 'dpp') return 'amber';
  if (type === 'revision') return 'red';
  return 'cobalt';
}

export function triggerTextDownload(text: string, filename: string, mime: string): void {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function resolveBlockRevision(
  block: Pick<ScheduledBlock, 'type' | 'revisionId' | 'subjectId' | 'chapterId' | 'title'>,
  revisions: EnrichedRevisionRow[],
): EnrichedRevisionRow | null {
  if (block.type !== 'revision' && !block.revisionId) return null;
  if (block.revisionId) {
    const exact = revisions.find((r) => r.id === block.revisionId);
    if (exact) return exact;
  }
  return revisions.find((rev) => blockMatchesRevisionRow(block, rev)) ?? null;
}

export function resolveBlockConfidence(
  block: Pick<ScheduledBlock, 'status' | 'confidence'>,
  date: string,
  revision: EnrichedRevisionRow | null,
): ConfidenceLevel | undefined {
  if (block.confidence) return block.confidence;
  if (block.status !== 'completed' || !revision) return undefined;
  const history = revision.history ?? [];
  for (let i = history.length - 1; i >= 0; i -= 1) {
    if (history[i].date === date) return history[i].confidence;
  }
  if (revision.lastRevisedDate === date) return revision.confidence;
  return undefined;
}

/**
 * Returns the month to nudge for GATE Wrapped during the last 3 days of a month
 * (current month) or the first 3 days of the next month (previous month).
 */
export function getWrappedNudgeMonth(todayIso: string): { key: string; label: string } | null {
  if (!isValidIsoDate(todayIso)) return null;
  const [y, m, d] = todayIso.split('-').map(Number);
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const formatMonth = (year: number, month1: number) => {
    const dt = new Date(Date.UTC(year, month1 - 1, 1));
    return {
      key: `${year}-${String(month1).padStart(2, '0')}`,
      label: dt.toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' }),
    };
  };
  if (d >= daysInMonth - 2) {
    return formatMonth(y, m);
  }
  if (d <= 3) {
    const prevYear = m === 1 ? y - 1 : y;
    const prevMonth = m === 1 ? 12 : m - 1;
    return formatMonth(prevYear, prevMonth);
  }
  return null;
}

export function formatMinuteOfDay(minute: number, opts?: { showNextDay?: boolean; compact?: boolean }): string {
  const safe = Math.max(0, Math.round(minute));
  const isNextDay = safe > 1440;
  const mod = safe % 1440;
  const h24 = Math.floor(mod / 60);
  const m = mod % 60;
  const suffix = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  const base = opts?.compact && m === 0 ? `${h12} ${suffix}` : `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
  return opts?.showNextDay && isNextDay ? `${base} (+1d)` : base;
}

export function minutesToTimeInput(minute: number): string {
  const mod = ((Math.round(minute) % 1440) + 1440) % 1440;
  const hh = Math.floor(mod / 60);
  const mm = mod % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function timeInputToMinutes(value: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  if (!Number.isInteger(hh) || !Number.isInteger(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) {
    return null;
  }
  return hh * 60 + mm;
}
