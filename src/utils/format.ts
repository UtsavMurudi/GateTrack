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
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const dt = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(dt.getTime()) && dt.toISOString().slice(0, 10) === value;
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
  return (value ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

export function diffDays(fromYmd: string, toYmd: string): number {
  const [y1, m1, d1] = fromYmd.split('-').map(Number);
  const [y2, m2, d2] = toYmd.split('-').map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000);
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
  const clean = tzOffset.replace(':', '').trim();
  let offsetMin = 330;
  if (/^[+-]\d{4}$/.test(clean)) {
    const sign = clean[0] === '-' ? -1 : 1;
    const h = Number(clean.slice(1, 3));
    const m = Number(clean.slice(3, 5));
    const total = sign * (h * 60 + m);
    if (m < 60 && total >= -12 * 60 && total <= 14 * 60) offsetMin = total;
  }
  const shifted = new Date(ms + offsetMin * 60_000);
  return `${String(shifted.getUTCHours()).padStart(2, '0')}:${String(shifted.getUTCMinutes()).padStart(2, '0')}`;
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
  if (type === 'dpp') return 'badge badge-amber';
  if (type === 'revision') return 'badge badge-red';
  if (type === 'pyq' || type === 'test') return 'badge badge-cobalt';
  return 'badge badge-neutral';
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
  URL.revokeObjectURL(url);
}
