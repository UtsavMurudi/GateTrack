import React, { useCallback, useEffect, useId, useMemo, useState } from 'react';
import type {
  ComparisonBucket,
  DaySessionLogItem,
  PeriodComparison,
  StudyClockGap,
  StudyClockInterval,
  StudyClockMarker,
  StudyClockRange,
  StudyClockResponse,
} from '@shared/types';
import { api } from '@/utils/api';
import { formatDateShort, formatMinutes, formatTimeInOffset } from '@/utils/format';
import { ActionButton, FieldInput, InfoTip, StatusDot } from './ui';
import { RefreshCw, Trash2 } from 'lucide-react';

export interface ReportsViewProps {
  today: string;
  timezoneOffset: string;
  ticktickConfigured: boolean;
  onRefreshBootstrap: () => Promise<void>;
  onOpenSettings: () => void;
  onNotify: (message: string, tone?: 'olive' | 'amber' | 'cobalt' | 'red') => void;
}

type ComparisonMode = 'week' | 'month';

const WEEKDAY_FULL: Record<string, string> = {
  Mon: 'MONDAY',
  Tue: 'TUESDAY',
  Wed: 'WEDNESDAY',
  Thu: 'THURSDAY',
  Fri: 'FRIDAY',
  Sat: 'SATURDAY',
  Sun: 'SUNDAY',
};

function formatMinuteOfDay(minute: number): string {
  const clamped = Math.max(0, Math.min(1440, Math.round(minute)));
  if (clamped === 1440) return '12:00 AM';
  const h24 = Math.floor(clamped / 60);
  const m = clamped % 60;
  const suffix = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
}

function formatHourStart(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:00${suffix}`;
}

function formatHourRange(hour: number): string {
  const h1 = ((hour % 24) + 24) % 24;
  const h2 = (h1 + 1) % 24;
  const s1 = h1 >= 12 ? 'PM' : 'AM';
  const s2 = h2 >= 12 ? 'PM' : 'AM';
  const n1 = h1 % 12 === 0 ? 12 : h1 % 12;
  const n2 = h2 % 12 === 0 ? 12 : h2 % 12;
  return s1 === s2 ? `${n1}–${n2} ${s2}` : `${n1} ${s1}–${n2} ${s2}`;
}

function formatSignedMinutes(mins: number): string {
  if (mins === 0) return '0m';
  return mins > 0 ? `+${formatMinutes(mins)}` : `−${formatMinutes(Math.abs(mins))}`;
}

function inlineDeltaText(current: number, previous: number, deltaPct: number | null): string {
  if (current === 0 && previous === 0) return '0';
  if (deltaPct === null) return 'NEW';
  if (deltaPct > 0) return `↑ ${deltaPct}%`;
  if (deltaPct < 0) return `↓ ${Math.abs(deltaPct)}%`;
  return '0%';
}

function inlineDeltaClass(current: number, previous: number, deltaPct: number | null): string {
  if (current === 0 && previous === 0) return 'rpt-fact-delta rpt-fact-delta-flat';
  if (deltaPct === null) return 'rpt-fact-delta rpt-fact-delta-flat';
  if (deltaPct > 0) return 'rpt-fact-delta rpt-fact-delta-up';
  if (deltaPct < 0) return 'rpt-fact-delta rpt-fact-delta-down';
  return 'rpt-fact-delta rpt-fact-delta-flat';
}

function inlineMinuteDeltaText(diff: number): string {
  if (diff === 0) return '0';
  return diff > 0 ? `↑ ${formatMinutes(diff)}` : `↓ ${formatMinutes(Math.abs(diff))}`;
}

function inlineMinuteDeltaClass(diff: number): string {
  if (diff > 0) return 'rpt-fact-delta rpt-fact-delta-up';
  if (diff < 0) return 'rpt-fact-delta rpt-fact-delta-down';
  return 'rpt-fact-delta rpt-fact-delta-flat';
}

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function annularWedgePath(
  cx: number,
  cy: number,
  innerR: number,
  outerR: number,
  startDeg: number,
  endDeg: number,
): string {
  const p1 = polarToCartesian(cx, cy, outerR, startDeg);
  const p2 = polarToCartesian(cx, cy, outerR, endDeg);
  const p3 = polarToCartesian(cx, cy, innerR, endDeg);
  const p4 = polarToCartesian(cx, cy, innerR, startDeg);
  return [
    `M ${p1.x.toFixed(2)} ${p1.y.toFixed(2)}`,
    `A ${outerR} ${outerR} 0 0 1 ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`,
    `L ${p3.x.toFixed(2)} ${p3.y.toFixed(2)}`,
    `A ${innerR} ${innerR} 0 0 0 ${p4.x.toFixed(2)} ${p4.y.toFixed(2)}`,
    'Z',
  ].join(' ');
}

interface TapeSelection {
  label: string;
  detail: string;
}

export const ReportsView: React.FC<ReportsViewProps> = ({
  today,
  timezoneOffset,
  ticktickConfigured,
  onRefreshBootstrap,
  onOpenSettings,
  onNotify,
}) => {
  const [date, setDate] = useState(today);
  const [clockRange, setClockRange] = useState<StudyClockRange>('week');
  const [compMode, setCompMode] = useState<ComparisonMode>('week');
  const [report, setReport] = useState<StudyClockResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hoveredHour, setHoveredHour] = useState<number | null>(null);
  const [hoveredBucket, setHoveredBucket] = useState<ComparisonBucket | null>(null);
  const [tapeHover, setTapeHover] = useState<TapeSelection | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const hatchId = useId();
  const clockGradPrefix = useId();

  const loadReport = useCallback(async (targetDate: string, targetRange: StudyClockRange) => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<StudyClockResponse>(
        `/ticktick/clock?date=${encodeURIComponent(targetDate)}&clockRange=${encodeURIComponent(targetRange)}`,
        { snapshotKey: `reports:${targetDate}:${targetRange}`, useSnapshotOnOffline: true },
      );
      setReport(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load Study Reports.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadReport(date, clockRange);
  }, [date, clockRange, loadReport]);

  const handleRefresh60d = async () => {
    if (!ticktickConfigured) {
      await loadReport(date, clockRange);
      onNotify(
        'Reloaded local study log. Configure TickTick token in Settings to pull 60-day stopwatch history.',
        'cobalt',
      );
      return;
    }
    setRefreshing(true);
    try {
      const syncRes = await api.get<{ source: string; warning?: string }>(
        `/ticktick/focus?date=${encodeURIComponent(date)}&refresh=1&days=60`,
      );
      await onRefreshBootstrap();
      await loadReport(date, clockRange);
      onNotify(
        syncRes.source === 'live'
          ? 'Synced last 60 days of TickTick stopwatch history.'
          : syncRes.warning ?? 'Loaded cached TickTick sessions.',
        syncRes.source === 'live' ? 'olive' : 'amber',
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to sync TickTick history.', 'red');
    } finally {
      setRefreshing(false);
    }
  };

  const handleDeleteSession = async (session: DaySessionLogItem) => {
    setDeletingId(session.id);
    try {
      await api.delete(`/ticktick/study-sessions/${encodeURIComponent(session.id)}`);
      await loadReport(date, clockRange);
      onNotify(`Deleted GateTrack stopwatch session (${session.durationMinutes}m).`, 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to delete session.', 'red');
    } finally {
      setDeletingId(null);
    }
  };

  const activeComparison = report
    ? compMode === 'week'
      ? report.weekComparison
      : report.monthComparison
    : null;

  const clockMax = useMemo(() => {
    if (!report) return 60;
    return Math.max(...report.hourlyMinutes, 30);
  }, [report]);

  const focusedHour = hoveredHour ?? report?.peakHour ?? null;
  const focusedHourMinutes =
    focusedHour !== null && report ? report.hourlyMinutes[focusedHour] ?? 0 : 0;
  const focusedHourShare =
    report && report.clockTotalMinutes > 0
      ? Math.round((focusedHourMinutes / report.clockTotalMinutes) * 100)
      : 0;

  // Timing tape overlap lanes (split height when TickTick + GateTrack overlap same minutes)
  const tapeLanes = useMemo(() => {
    if (!report) return [] as Array<{ iv: StudyClockInterval; y: number; h: number }>;
    return report.intervals.map((iv) => {
      const overlapsOtherSource = report.intervals.some(
        (other) =>
          other.source !== iv.source &&
          other.startMinute < iv.endMinute &&
          other.endMinute > iv.startMinute,
      );
      if (!overlapsOtherSource) return { iv, y: 24, h: 52 };
      return iv.source === 'ticktick' ? { iv, y: 24, h: 25 } : { iv, y: 51, h: 25 };
    });
  }, [report]);

  // Last.fm-style clean paired bar chart (bright current left, muted same-hue previous right)
  const renderComparisonChart = (comp: PeriodComparison) => {
    const svgW = 460;
    const svgH = 236;
    const padL = 4;
    const padR = 76;
    const padT = 16;
    const padB = 30;
    const plotW = svgW - padL - padR;
    const plotH = svgH - padT - padB;
    const maxVal = Math.max(
      ...comp.buckets.flatMap((b) => [b.currentMinutes, b.previousMinutes]),
      comp.avgMinutes,
      60,
    );
    const yFor = (mins: number) => padT + plotH - (mins / maxVal) * plotH;
    const count = comp.buckets.length || 1;
    const groupW = plotW / count;
    const barW = Math.min(20, Math.max(10, groupW * 0.34));
    const pairGap = 2;

    const yBest = comp.bestMinutes > 0 ? yFor(comp.bestMinutes) : null;
    const yAvg = comp.avgMinutes > 0 ? yFor(comp.avgMinutes) : null;
    const closeLines = yBest !== null && yAvg !== null && Math.abs(yAvg - yBest) < 16;
    const avgLabelY = yAvg !== null ? (closeLines ? Math.min(padT + plotH - 4, yAvg + 13) : yAvg) : null;

    return (
      <svg
        viewBox={`0 0 ${svgW} ${svgH}`}
        width="100%"
        style={{ display: 'block', maxHeight: '264px' }}
        role="img"
        aria-label={`${compMode === 'week' ? 'Weekly' : 'Monthly'} study time comparison bar chart`}
      >
        {/* Minimal horizontal hairline gridlines like Last.fm */}
        {[0, 0.5, 1].map((frac) => {
          const y = padT + plotH * (1 - frac);
          return (
            <line
              key={frac}
              x1={padL}
              y1={y}
              x2={padL + plotW}
              y2={y}
              stroke="var(--surface-line)"
              strokeOpacity={frac === 0 ? 0.5 : 0.22}
              strokeWidth={1}
            />
          );
        })}

        {/* Paired vertical bars: Current (left, bright), Previous (right, muted same hue) */}
        {comp.buckets.map((b, i) => {
          const gx = padL + i * groupW;
          const cx = gx + groupW / 2;
          const curH = b.currentMinutes > 0 ? Math.max(3, (b.currentMinutes / maxVal) * plotH) : 0;
          const prevH = b.previousMinutes > 0 ? Math.max(3, (b.previousMinutes / maxVal) * plotH) : 0;
          const curX = cx - barW - pairGap / 2;
          const prevX = cx + pairGap / 2;
          const isSelectedDay = compMode === 'week' && b.date === date;
          const isHovered = hoveredBucket?.key === b.key;

          return (
            <g
              key={b.key}
              className="rpt-bar-hit"
              tabIndex={0}
              role={compMode === 'week' && b.date ? 'button' : undefined}
              aria-label={`${b.label} (${b.detailLabel}): ${formatMinutes(b.currentMinutes)} current vs ${formatMinutes(b.previousMinutes)} previous`}
              onMouseEnter={() => setHoveredBucket(b)}
              onMouseLeave={() => setHoveredBucket(null)}
              onFocus={() => setHoveredBucket(b)}
              onBlur={() => setHoveredBucket(null)}
              onClick={() => {
                if (compMode === 'week' && b.date) setDate(b.date);
              }}
              onKeyDown={(e) => {
                if (compMode === 'week' && b.date && (e.key === 'Enter' || e.key === ' ')) {
                  e.preventDefault();
                  setDate(b.date);
                }
              }}
            >
              <rect
                className="rpt-hit-bg"
                x={gx + 1}
                y={padT - 2}
                width={Math.max(10, groupW - 2)}
                height={plotH + 26}
                fill={isHovered ? 'var(--bg-hover)' : 'transparent'}
                stroke="none"
              />
              {/* Current period bar */}
              {curH > 0 ? (
                <rect
                  x={curX}
                  y={padT + plotH - curH}
                  width={barW}
                  height={curH}
                  fill="var(--rpt-bar-cur)"
                  fillOpacity={b.isFuture ? 0.35 : 1}
                />
              ) : (
                <rect
                  x={curX}
                  y={padT + plotH - 2}
                  width={barW}
                  height={2}
                  fill="var(--surface-line)"
                  fillOpacity={b.isFuture ? 0.14 : 0.3}
                />
              )}
              {/* Previous period bar */}
              {prevH > 0 ? (
                <rect
                  x={prevX}
                  y={padT + plotH - prevH}
                  width={barW}
                  height={prevH}
                  fill="var(--rpt-bar-prev)"
                />
              ) : (
                <rect
                  x={prevX}
                  y={padT + plotH - 2}
                  width={barW}
                  height={2}
                  fill="var(--surface-line)"
                  fillOpacity={0.18}
                />
              )}

              {/* X-axis label */}
              <text
                x={cx}
                y={padT + plotH + 17}
                textAnchor="middle"
                fontFamily="var(--font-mono)"
                fontSize={10.5}
                fontWeight={isSelectedDay || b.isToday ? 700 : 400}
                fill={isSelectedDay || b.isToday ? 'var(--text-primary)' : 'var(--text-tertiary)'}
              >
                {b.label}
              </text>
              {isSelectedDay && (
                <rect x={cx - 10} y={padT + plotH + 22} width={20} height={2} fill="var(--rpt-bar-cur)" />
              )}
            </g>
          );
        })}

        {/* Quiet AVG dashed reference line */}
        {yAvg !== null && avgLabelY !== null && (
          <g pointerEvents="none">
            <line
              x1={padL}
              y1={yAvg}
              x2={padL + plotW + 6}
              y2={yAvg}
              stroke="var(--rpt-avg-line)"
              strokeDasharray="4 4"
              strokeWidth={1}
              strokeOpacity={0.85}
            />
            <text
              x={padL + plotW + 10}
              y={avgLabelY + 3.5}
              fontFamily="var(--font-mono)"
              fontSize={9.5}
              fontWeight={700}
              fill="var(--rpt-avg-line)"
            >
              AVG {formatMinutes(comp.avgMinutes)}
            </text>
          </g>
        )}

        {/* Quiet BEST dotted reference line */}
        {yBest !== null && (
          <g pointerEvents="none">
            <line
              x1={padL}
              y1={yBest}
              x2={padL + plotW + 6}
              y2={yBest}
              stroke="var(--rpt-best-line)"
              strokeDasharray="2 3"
              strokeWidth={1}
              strokeOpacity={0.85}
            />
            <text
              x={padL + plotW + 10}
              y={yBest + 3.5}
              fontFamily="var(--font-mono)"
              fontSize={9.5}
              fontWeight={700}
              fill="var(--rpt-best-line)"
            >
              BEST {formatMinutes(comp.bestMinutes)}
            </text>
          </g>
        )}
      </svg>
    );
  };

  // Iconic Last.fm full 24-slice solid circular clock wheel with smooth per-slice + radial gradation
  const renderListeningClock = () => {
    const size = 256;
    const cx = size / 2;
    const cy = size / 2;
    const innerR = 46;
    const outerMaxR = 122;
    const hourly = report?.hourlyMinutes ?? Array.from({ length: 24 }, () => 0);

    // Smooth continuous blue ramp from pale ice-blue (lowest active hour) -> vibrant cobalt (peak).
    const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
    const activeHours = hourly.filter((m) => m > 0);
    const minActive = activeHours.length > 0 ? Math.min(...activeHours) : 0;
    const span = Math.max(1, clockMax - minActive);

    const sliceStops = (ratio: number) => {
      // ratio in [0, 1] normalized between minActive and clockMax
      const t = Math.max(0, Math.min(1, ratio));
      const hue = lerp(212, 220, t);
      const sat = lerp(92, 100, t);
      // Outer tip matches exact Last.fm intensity; inner edge sits slightly deeper/softer for silky gradation.
      const outerLight = lerp(84, 52, t);
      const innerLight = lerp(70, 38, t);
      return {
        inner: `hsl(${hue.toFixed(1)}, ${sat.toFixed(1)}%, ${innerLight.toFixed(1)}%)`,
        outer: `hsl(${hue.toFixed(1)}, ${sat.toFixed(1)}%, ${outerLight.toFixed(1)}%)`,
      };
    };

    return (
      <svg
        viewBox={`0 0 ${size} ${size}`}
        width="100%"
        style={{ maxWidth: '260px', display: 'block' }}
        role="img"
        aria-label="24-hour radial study clock showing minutes studied in each hour"
      >
        <defs>
          {hourly.map((mins, h) => {
            if (mins <= 0) return null;
            const norm = activeHours.length <= 1 ? 1 : (mins - minActive) / span;
            const { inner, outer } = sliceStops(norm);
            return (
              <radialGradient
                key={`grad-${h}`}
                id={`${clockGradPrefix}-h-${h}`}
                gradientUnits="userSpaceOnUse"
                cx={cx}
                cy={cy}
                r={outerMaxR}
              >
                <stop offset={(innerR / outerMaxR).toFixed(3)} stopColor={inner} />
                <stop offset="1" stopColor={outer} />
              </radialGradient>
            );
          })}
        </defs>

        {/* 24 full dark sector background slices */}
        {Array.from({ length: 24 }, (_, h) => {
          const startDeg = h * 15;
          const endDeg = (h + 1) * 15;
          return (
            <path
              key={`bg-${h}`}
              d={annularWedgePath(cx, cy, innerR, outerMaxR, startDeg, endDeg)}
              fill="var(--rpt-wheel-empty)"
              stroke="var(--rpt-wheel-gap)"
              strokeWidth={1.4}
            />
          );
        })}

        {/* Active blue radial slices with continuous per-slice + radial gradation */}
        {hourly.map((mins, h) => {
          const startDeg = h * 15;
          const endDeg = (h + 1) * 15;
          const ratio = mins > 0 ? mins / clockMax : 0;
          const outerR = mins > 0 ? innerR + Math.max(10, ratio * (outerMaxR - innerR)) : innerR;
          const dimmed = hoveredHour !== null && hoveredHour !== h;

          return (
            <g
              key={`slice-${h}`}
              className="rpt-clock-vane"
              tabIndex={0}
              role="button"
              aria-label={`${formatHourRange(h)}: ${formatMinutes(mins)}`}
              style={{ opacity: dimmed ? 0.38 : 1 }}
              onMouseEnter={() => setHoveredHour(h)}
              onMouseLeave={() => setHoveredHour(null)}
              onFocus={() => setHoveredHour(h)}
              onBlur={() => setHoveredHour(null)}
            >
              {/* Invisible full-sector hit target so hovering empty hours works seamlessly */}
              <path
                d={annularWedgePath(cx, cy, innerR, outerMaxR, startDeg, endDeg)}
                fill="transparent"
              />
              {mins > 0 && (
                <path
                  d={annularWedgePath(cx, cy, innerR, outerR, startDeg, endDeg)}
                  fill={`url(#${clockGradPrefix}-h-${h})`}
                  stroke="var(--rpt-wheel-gap)"
                  strokeWidth={1.4}
                />
              )}
            </g>
          );
        })}

        {/* Clean inner hub with minimal 00 / 06 / 12 / 18 numerals just like Last.fm */}
        <circle cx={cx} cy={cy} r={innerR - 0.5} fill="var(--rpt-hub-bg)" />
        <text
          x={cx}
          y={cy - 26}
          textAnchor="middle"
          fontFamily="var(--font-mono)"
          fontSize={10}
          fontWeight={600}
          fill="var(--text-secondary)"
        >
          00
        </text>
        <text
          x={cx + 28}
          y={cy + 3.5}
          textAnchor="middle"
          fontFamily="var(--font-mono)"
          fontSize={10}
          fontWeight={600}
          fill="var(--text-secondary)"
        >
          06
        </text>
        <text
          x={cx}
          y={cy + 33}
          textAnchor="middle"
          fontFamily="var(--font-mono)"
          fontSize={10}
          fontWeight={600}
          fill="var(--text-secondary)"
        >
          12
        </text>
        <text
          x={cx - 28}
          y={cy + 3.5}
          textAnchor="middle"
          fontFamily="var(--font-mono)"
          fontSize={10}
          fontWeight={600}
          fill="var(--text-secondary)"
        >
          18
        </text>
      </svg>
    );
  };

  // Full 12:00 AM -> 12:00 AM timing tape SVG
  const renderTimingTape = (data: StudyClockResponse) => {
    const svgW = 960;
    const svgH = 102;
    const padX = 12;
    const trackW = svgW - padX * 2;
    const xForMin = (m: number) => padX + (Math.max(0, Math.min(1440, m)) / 1440) * trackW;

    const selectGap = (g: StudyClockGap): TapeSelection => ({
      label: `${formatMinuteOfDay(g.startMinute)} – ${formatMinuteOfDay(g.endMinute)}`,
      detail: `${formatMinutes(g.durationMinutes)} · ${g.isFuture ? 'Remaining today' : 'Unstudied time'}`,
    });
    const selectInterval = (iv: StudyClockInterval): TapeSelection => ({
      label: `${formatMinuteOfDay(iv.startMinute)} – ${formatMinuteOfDay(iv.endMinute)}`,
      detail: `${formatMinutes(iv.durationMinutes)} · ${iv.subjectCode ? `${iv.subjectCode} · ` : ''}${iv.title} · ${iv.source === 'ticktick' ? 'TickTick' : 'GateTrack'}`,
    });
    const selectMarker = (mk: StudyClockMarker): TapeSelection => ({
      label: formatMinuteOfDay(mk.minute),
      detail: `Completed (${mk.kind})${mk.subjectCode ? ` · ${mk.subjectCode}` : ''} · ${mk.title} (no timer)`,
    });

    return (
      <div className="rpt-tape-scroll">
        <div className="rpt-tape-inner">
          <svg
            viewBox={`0 0 ${svgW} ${svgH}`}
            width="100%"
            style={{ display: 'block' }}
            role="img"
            aria-label={`Full-day 12:00 AM to 12:00 AM timing diagram for ${data.date}`}
          >
            <defs>
              <pattern
                id={hatchId}
                width="8"
                height="8"
                patternUnits="userSpaceOnUse"
                patternTransform="rotate(45)"
              >
                <line x1="0" y1="0" x2="0" y2="8" stroke="var(--rpt-hatch)" strokeWidth="2" />
              </pattern>
            </defs>

            {[0, 180, 360, 540, 720, 900, 1080, 1260, 1440].map((m) => {
              const x = xForMin(m);
              const label =
                m === 0 || m === 1440 ? '12a' : m === 720 ? '12p' : m < 720 ? `${m / 60}a` : `${(m - 720) / 60}p`;
              return (
                <g key={`ruler-${m}`}>
                  <line x1={x} y1={18} x2={x} y2={24} stroke="var(--surface-line)" strokeWidth={1} />
                  <text
                    x={x}
                    y={12}
                    textAnchor={m === 0 ? 'start' : m === 1440 ? 'end' : 'middle'}
                    fontFamily="var(--font-mono)"
                    fontSize={10}
                    fontWeight={500}
                    fill="var(--text-tertiary)"
                  >
                    {label}
                  </text>
                </g>
              );
            })}

            <rect
              x={padX}
              y={24}
              width={trackW}
              height={52}
              fill="var(--bg-canvas)"
              stroke="var(--border-subtle)"
              strokeWidth={1}
            />

            {data.gaps.map((g, i) => {
              const x = xForMin(g.startMinute);
              const w = Math.max(1, xForMin(g.endMinute) - x);
              return (
                <rect
                  key={`gap-${i}`}
                  x={x}
                  y={24.5}
                  width={w}
                  height={51}
                  fill={g.isFuture ? 'transparent' : `url(#${hatchId})`}
                  style={{ cursor: 'pointer' }}
                  tabIndex={0}
                  role="button"
                  aria-label={`${formatMinuteOfDay(g.startMinute)} to ${formatMinuteOfDay(g.endMinute)}: ${g.isFuture ? 'remaining' : 'unstudied'} ${formatMinutes(g.durationMinutes)}`}
                  onMouseEnter={() => setTapeHover(selectGap(g))}
                  onMouseLeave={() => setTapeHover(null)}
                  onFocus={() => setTapeHover(selectGap(g))}
                  onBlur={() => setTapeHover(null)}
                />
              );
            })}

            {tapeLanes.map(({ iv, y, h }) => {
              const x = xForMin(iv.startMinute);
              const w = Math.max(3, xForMin(iv.endMinute) - x);
              return (
                <rect
                  key={iv.id}
                  x={x}
                  y={y}
                  width={w}
                  height={h}
                  fill={iv.source === 'ticktick' ? 'var(--rpt-tt)' : 'var(--rpt-sw)'}
                  style={{ cursor: 'pointer' }}
                  tabIndex={0}
                  role="button"
                  aria-label={`${iv.title}: ${formatMinuteOfDay(iv.startMinute)} to ${formatMinuteOfDay(iv.endMinute)}`}
                  onMouseEnter={() => setTapeHover(selectInterval(iv))}
                  onMouseLeave={() => setTapeHover(null)}
                  onFocus={() => setTapeHover(selectInterval(iv))}
                  onBlur={() => setTapeHover(null)}
                />
              );
            })}

            {data.nowMinute !== null && data.date === data.today && (
              <g pointerEvents="none">
                <line
                  x1={xForMin(data.nowMinute)}
                  y1={18}
                  x2={xForMin(data.nowMinute)}
                  y2={80}
                  stroke="var(--rpt-pin)"
                  strokeWidth={2}
                />
                <rect
                  x={Math.min(svgW - 42, Math.max(padX, xForMin(data.nowMinute) - 15))}
                  y={79}
                  width={30}
                  height={12}
                  fill="var(--rpt-pin)"
                />
                <text
                  x={Math.min(svgW - 27, Math.max(padX + 15, xForMin(data.nowMinute)))}
                  y={88}
                  textAnchor="middle"
                  fontFamily="var(--font-mono)"
                  fontSize={8}
                  fontWeight={700}
                  fill="var(--rpt-pin-ink)"
                >
                  NOW
                </text>
              </g>
            )}

            <line
              x1={padX}
              y1={91}
              x2={padX + trackW}
              y2={91}
              stroke="var(--border-subtle)"
              strokeDasharray="2 4"
              strokeWidth={1}
            />
            {data.markers.map((mk) => {
              const cx = xForMin(mk.minute);
              return (
                <rect
                  key={mk.id}
                  x={cx - 4.5}
                  y={86.5}
                  width={9}
                  height={9}
                  transform={`rotate(45 ${cx} 91)`}
                  fill="var(--rpt-pin)"
                  stroke="var(--rpt-pin-ink)"
                  strokeWidth={0.85}
                  style={{ cursor: 'pointer' }}
                  tabIndex={0}
                  role="button"
                  aria-label={`Completed ${mk.title} at ${formatMinuteOfDay(mk.minute)}`}
                  onMouseEnter={() => setTapeHover(selectMarker(mk))}
                  onMouseLeave={() => setTapeHover(null)}
                  onFocus={() => setTapeHover(selectMarker(mk))}
                  onBlur={() => setTapeHover(null)}
                />
              );
            })}
          </svg>
        </div>
      </div>
    );
  };

  const busiestPeriodText = activeComparison?.bestLabel
    ? compMode === 'week'
      ? (WEEKDAY_FULL[activeComparison.bestLabel] ?? activeComparison.bestLabel.toUpperCase())
      : activeComparison.bestLabel
    : '—';

  const defaultTapeSummary = report
    ? [
        `Studied ${formatMinutes(report.dayStudiedMinutes)} (${Math.round((report.dayStudiedMinutes / 1440) * 100)}%)`,
        `Unstudied ${formatMinutes(report.dayUnstudiedElapsedMinutes)}`,
        report.dayRemainingMinutes > 0 ? `Remaining ${formatMinutes(report.dayRemainingMinutes)}` : null,
        report.longestUnstudiedGap
          ? `Longest gap ${formatMinuteOfDay(report.longestUnstudiedGap.startMinute)}–${formatMinuteOfDay(report.longestUnstudiedGap.endMinute)} (${formatMinutes(report.longestUnstudiedGap.durationMinutes)})`
          : null,
      ]
        .filter(Boolean)
        .join(' · ')
    : '';

  return (
    <div className="flex-col" style={{ gap: '26px' }}>
      {/* Clean Quick Facts header + date/refresh controls */}
      <section className="flex-col" style={{ gap: '16px' }} aria-label="Quick facts">
        <div className="rpt-page-head">
          <h2 className="rpt-title-underline">Quick Facts</h2>
          <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
            <div style={{ width: '144px' }}>
              <FieldInput
                type="date"
                value={date}
                onChange={(e) => {
                  if (e.target.value) setDate(e.target.value);
                }}
                aria-label="Select report date"
              />
            </div>
            <ActionButton
              size="sm"
              status={refreshing ? 'amber' : 'cobalt'}
              disabled={refreshing}
              onClick={() => void handleRefresh60d()}
            >
              <RefreshCw size={12} aria-hidden="true" />
              {refreshing ? 'Syncing 60d...' : ticktickConfigured ? 'Refresh 60d' : 'Reload'}
            </ActionButton>
          </div>
        </div>

        <div className="rpt-facts-grid">
          <div className="rpt-fact-tile">
            <span className="rpt-fact-label">This week</span>
            <div className="rpt-fact-main">
              <span className="rpt-fact-value">
                {report ? formatMinutes(report.weekComparison.currentTotalMinutes) : '—'}
              </span>
              {report && (
                <span
                  className={inlineDeltaClass(
                    report.weekComparison.currentTotalMinutes,
                    report.weekComparison.previousTotalMinutes,
                    report.weekComparison.deltaPct,
                  )}
                >
                  {inlineDeltaText(
                    report.weekComparison.currentTotalMinutes,
                    report.weekComparison.previousTotalMinutes,
                    report.weekComparison.deltaPct,
                  )}
                </span>
              )}
            </div>
            <span className="rpt-fact-vs">
              {report ? `vs. ${formatMinutes(report.weekComparison.previousTotalMinutes)} (last week)` : 'Loading...'}
            </span>
          </div>

          <div className="rpt-fact-tile">
            <span className="rpt-fact-label">This month</span>
            <div className="rpt-fact-main">
              <span className="rpt-fact-value">
                {report ? formatMinutes(report.monthComparison.currentTotalMinutes) : '—'}
              </span>
              {report && (
                <span
                  className={inlineDeltaClass(
                    report.monthComparison.currentTotalMinutes,
                    report.monthComparison.previousTotalMinutes,
                    report.monthComparison.deltaPct,
                  )}
                >
                  {inlineDeltaText(
                    report.monthComparison.currentTotalMinutes,
                    report.monthComparison.previousTotalMinutes,
                    report.monthComparison.deltaPct,
                  )}
                </span>
              )}
            </div>
            <span className="rpt-fact-vs">
              {report ? `vs. ${formatMinutes(report.monthComparison.previousTotalMinutes)} (${report.monthComparison.prevLabel})` : 'Loading...'}
            </span>
          </div>

          <div className="rpt-fact-tile">
            <span className="rpt-fact-label">Daily average</span>
            <div className="rpt-fact-main">
              <span className="rpt-fact-value">
                {report ? formatMinutes(report.weekComparison.avgMinutes) : '—'}
              </span>
              <span className="rpt-fact-unit">/day</span>
              {report && (
                <span
                  className={inlineMinuteDeltaClass(
                    report.weekComparison.avgMinutes - report.weekComparison.prevAvgMinutes,
                  )}
                >
                  {inlineMinuteDeltaText(
                    report.weekComparison.avgMinutes - report.weekComparison.prevAvgMinutes,
                  )}
                </span>
              )}
            </div>
            <span className="rpt-fact-vs">
              {report
                ? `vs. ${formatMinutes(report.weekComparison.prevAvgMinutes)}/day · ${report.weekComparison.daysStudied}/7 active`
                : 'Loading...'}
            </span>
          </div>

          <div className="rpt-fact-tile">
            <span className="rpt-fact-label">Most active day</span>
            <div className="rpt-fact-main">
              <span className="rpt-fact-value">
                {report ? formatMinutes(report.weekComparison.bestMinutes) : '—'}
              </span>
              {report?.weekComparison.bestLabel && (
                <span className="rpt-fact-unit">{report.weekComparison.bestLabel.toUpperCase()}</span>
              )}
              {report && (
                <span
                  className={inlineMinuteDeltaClass(
                    report.weekComparison.bestMinutes - report.weekComparison.prevBestMinutes,
                  )}
                >
                  {inlineMinuteDeltaText(
                    report.weekComparison.bestMinutes - report.weekComparison.prevBestMinutes,
                  )}
                </span>
              )}
            </div>
            <span className="rpt-fact-vs">
              {report ? `vs. ${formatMinutes(report.weekComparison.prevBestMinutes)} (last week)` : 'Loading...'}
            </span>
          </div>
        </div>
      </section>

      {error && (
        <div className="feedback-callout flex-between flex-wrap gap-2" style={{ padding: '12px 14px' }}>
          <span className="font-mono-tech" style={{ fontSize: '12px' }}>
            {error}
          </span>
          <ActionButton size="sm" onClick={() => void loadReport(date, clockRange)}>
            Retry
          </ActionButton>
        </div>
      )}

      <h2 className="rpt-title-underline" style={{ alignSelf: 'flex-start', marginBottom: '-10px' }}>
        Charts
      </h2>

      {/* Side-by-side Last.fm Charts Row (NO nested card soup) */}
      <div className="rpt-charts-grid">
        {/* Left: Weekly / Monthly Bar Chart */}
        <section className="rpt-chart-section" aria-label="Period study comparison">
          <div className="rpt-section-head">
            <h3 className="rpt-section-title">
              {compMode === 'week' ? 'Weekly Study Time' : 'Monthly Study Time'}
            </h3>
            <div className="rpt-seg" role="group" aria-label="Comparison period">
              <button
                type="button"
                className="rpt-seg-btn"
                aria-pressed={compMode === 'week'}
                onClick={() => {
                  setHoveredBucket(null);
                  setCompMode('week');
                }}
              >
                Week
              </button>
              <button
                type="button"
                className="rpt-seg-btn"
                aria-pressed={compMode === 'month'}
                onClick={() => {
                  setHoveredBucket(null);
                  setCompMode('month');
                }}
              >
                Month
              </button>
            </div>
          </div>

          <div className="rpt-legend">
            <span className="rpt-legend-item">
              <span className="rpt-swatch" style={{ background: 'var(--rpt-bar-cur)' }} />
              {compMode === 'week' ? 'This week' : 'This month'}
            </span>
            <span className="rpt-legend-item">
              <span className="rpt-swatch" style={{ background: 'var(--rpt-bar-prev)' }} />
              {compMode === 'week' ? 'Last week' : 'Last month'}
            </span>
          </div>

          {loading && !activeComparison ? (
            <div className="rpt-skel" style={{ height: '240px' }} />
          ) : activeComparison ? (
            <>
              <div className="rpt-chart-body">
                <div>{renderComparisonChart(activeComparison)}</div>
                <div className="rpt-side-stats">
                  <div className="rpt-side-stat">
                    <span className="rpt-side-label">
                      {compMode === 'week' ? 'Busiest day' : 'Busiest bucket'}
                    </span>
                    <span className="rpt-side-value">{busiestPeriodText}</span>
                  </div>
                  <div className="rpt-side-stat">
                    <span className="rpt-side-label">
                      {compMode === 'week' ? 'Best day total' : 'Best bucket total'}
                    </span>
                    <span className="rpt-side-value">
                      {formatMinutes(activeComparison.bestMinutes)}
                    </span>
                    <span className="rpt-side-sub">
                      prev {formatMinutes(activeComparison.prevBestMinutes)}
                    </span>
                  </div>
                  <div className="rpt-side-stat">
                    <span className="rpt-side-label">
                      {compMode === 'week' ? 'Daily average' : 'Bucket average'}
                    </span>
                    <span className="rpt-side-value">
                      {formatMinutes(activeComparison.avgMinutes)}
                    </span>
                    <span className="rpt-side-sub">
                      prev {formatMinutes(activeComparison.prevAvgMinutes)} · {activeComparison.daysStudied}/{activeComparison.periodDays} active
                    </span>
                  </div>
                </div>
              </div>

              <div className="rpt-inline-readout">
                {hoveredBucket ? (
                  <>
                    <strong>{hoveredBucket.label}</strong> ({hoveredBucket.detailLabel}) ·{' '}
                    <strong>{formatMinutes(hoveredBucket.currentMinutes)}</strong> vs{' '}
                    {formatMinutes(hoveredBucket.previousMinutes)} ({formatSignedMinutes(hoveredBucket.deltaMinutes)})
                  </>
                ) : compMode === 'week' ? (
                  <>
                    Delta vs last week: <strong>{formatSignedMinutes(activeComparison.deltaMinutes)}</strong> · Click any day bar for its 12a–12a tape.
                  </>
                ) : (
                  <>
                    Delta vs last month: <strong>{formatSignedMinutes(activeComparison.deltaMinutes)}</strong> · W5 covers remaining calendar days.
                  </>
                )}
              </div>
            </>
          ) : null}
        </section>

        {/* Right: Iconic 24-slice Listening Clock */}
        <section className="rpt-chart-section" aria-label="Study clock">
          <div className="rpt-section-head">
            <h3 className="rpt-section-title">Study Clock</h3>
            <div className="flex-row gap-2" style={{ alignItems: 'center', flexShrink: 0 }}>
              <div className="rpt-seg" role="group" aria-label="Study clock history window">
                {(
                  [
                    ['week', 'Week'],
                    ['30d', '30D'],
                    ['all', 'All'],
                  ] as Array<[StudyClockRange, string]>
                ).map(([val, lbl]) => (
                  <button
                    key={val}
                    type="button"
                    className="rpt-seg-btn"
                    aria-pressed={clockRange === val}
                    onClick={() => setClockRange(val)}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
              <InfoTip
                align="end"
                placement="below"
                label="About clock range"
                text="WEEK = selected Mon–Sun week · 30D = last 30 days · ALL = all logged sessions."
              />
            </div>
          </div>

          <div className="rpt-legend">
            <span className="rpt-legend-item">
              <span>Low</span>
              <span
                style={{
                  display: 'inline-block',
                  width: '56px',
                  height: '7px',
                  background: 'linear-gradient(90deg, hsl(212, 92%, 84%), hsl(216, 96%, 68%), hsl(220, 100%, 52%))',
                }}
              />
              <span>Peak</span>
            </span>
          </div>

          {loading && !report ? (
            <div className="rpt-skel" style={{ height: '240px' }} />
          ) : (
            <>
              <div className="rpt-chart-body">
                <div className="rpt-clock-wrap">{renderListeningClock()}</div>
                <div className="rpt-side-stats">
                  <div className="rpt-side-stat">
                    <span className="rpt-side-label">
                      {hoveredHour !== null ? 'Selected hour' : 'Busiest hour'}
                    </span>
                    <span className="rpt-side-value">
                      {focusedHour !== null ? formatHourStart(focusedHour) : '—'}
                    </span>
                    {focusedHour !== null && (
                      <span className="rpt-side-sub">{formatHourRange(focusedHour)}</span>
                    )}
                  </div>
                  <div className="rpt-side-stat">
                    <span className="rpt-side-label">
                      {hoveredHour !== null ? 'Time in hour' : 'Time in busiest hour'}
                    </span>
                    <span className="rpt-side-value">
                      {focusedHour !== null ? formatMinutes(focusedHourMinutes) : '—'}
                    </span>
                    {focusedHour !== null && (
                      <span className="rpt-side-sub">
                        {focusedHourShare}% of {formatMinutes(report?.clockTotalMinutes ?? 0)}
                      </span>
                    )}
                  </div>
                  {report?.chronotype && (
                    <div className="rpt-side-stat">
                      <span className="rpt-side-label">Pattern</span>
                      <span className="rpt-side-value" style={{ fontSize: '15px' }}>
                        {report.chronotype.toUpperCase()}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              <div className="rpt-inline-readout">
                Hover or tab through any slice to inspect its exact hour total.
              </div>
            </>
          )}
        </section>
      </div>

      {/* Full 12:00 AM -> 12:00 AM Timing Tape */}
      <section className="rpt-divider-section" aria-label="Full day timing tape">
        <div className="rpt-section-head">
          <h3 className="rpt-section-title">
            Full Day · {formatDateShort(date)} (12:00 AM – 12:00 AM)
          </h3>
          {report && (
            <span className="font-mono-tech text-secondary tabular-nums" style={{ fontSize: '11px', whiteSpace: 'nowrap' }}>
              6a–12a gap:{' '}
              <strong className="text-bright">
                {report.daytimeLongestGap
                  ? formatMinutes(report.daytimeLongestGap.durationMinutes)
                  : formatMinutes(report.daytimeUnstudiedElapsedMinutes)}
              </strong>{' '}
              ({formatMinutes(report.daytimeUnstudiedElapsedMinutes)} total)
            </span>
          )}
        </div>

        {loading && !report ? (
          <div className="rpt-skel" style={{ height: '112px' }} />
        ) : report ? (
          <>
            {renderTimingTape(report)}
            <div className="flex-between flex-wrap gap-3">
              <div className="rpt-inline-readout">
                {tapeHover ? (
                  <>
                    <strong>{tapeHover.label}</strong> · {tapeHover.detail}
                  </>
                ) : (
                  defaultTapeSummary
                )}
              </div>
              <div className="rpt-legend">
                <span className="rpt-legend-item">
                  <span className="rpt-swatch" style={{ background: 'var(--rpt-tt)' }} />
                  TickTick
                </span>
                <span className="rpt-legend-item">
                  <span className="rpt-swatch" style={{ background: 'var(--rpt-sw)' }} />
                  GateTrack
                </span>
                <span className="rpt-legend-item">
                  <span
                    className="rpt-swatch"
                    style={{
                      background:
                        'repeating-linear-gradient(45deg, var(--rpt-hatch), var(--rpt-hatch) 2px, transparent 2px, transparent 5px)',
                      border: '1px solid var(--surface-line)',
                    }}
                  />
                  Unstudied
                </span>
                <span className="rpt-legend-item">
                  <span
                    className="rpt-swatch-diamond"
                    style={{ background: 'var(--rpt-pin)', border: '1px solid var(--rpt-pin-ink)' }}
                  />
                  Completed dot
                </span>
              </div>
            </div>
          </>
        ) : null}
      </section>

      {/* Streamlined Unified Day Session Log */}
      <section className="rpt-divider-section" aria-label="Day session log">
        <div className="rpt-section-head">
          <h3 className="rpt-section-title">
            Session Log · {formatDateShort(date)} ({report?.dayLog.length ?? 0})
          </h3>
        </div>

        {!report || report.dayLog.length === 0 ? (
          <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center', padding: '8px 0' }}>
            <StatusDot color="off" />
            <span className="font-mono-tech text-secondary" style={{ fontSize: '12px' }}>
              No stopwatch sessions on {formatDateShort(date)}. Start any block&apos;s stopwatch in Timetable (runs ≥ 60s save automatically) or sync TickTick.
            </span>
            {!ticktickConfigured && (
              <ActionButton size="sm" variant="primary" onClick={onOpenSettings}>
                Configure TickTick
              </ActionButton>
            )}
          </div>
        ) : (
          <div className="ui-table-wrap">
            <table className="ui-table">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Title</th>
                  <th>Subject</th>
                  <th>Source</th>
                  <th>Duration</th>
                  <th style={{ width: '90px' }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {report.dayLog.map((item) => (
                  <tr key={`${item.source}:${item.id}:${item.startMinute}`}>
                    <td className="font-mono-tech tabular-nums" style={{ whiteSpace: 'nowrap' }}>
                      {formatTimeInOffset(item.startTime, timezoneOffset)} –{' '}
                      {formatTimeInOffset(item.endTime, timezoneOffset)}
                    </td>
                    <td className="text-bright" style={{ fontWeight: 600 }}>
                      {item.title}
                    </td>
                    <td className="font-mono-tech text-muted">{item.subjectCode ?? '—'}</td>
                    <td>
                      <span className={`badge ${item.source === 'ticktick' ? 'badge-cobalt' : 'badge-olive'}`}>
                        {item.source === 'ticktick' ? 'TickTick' : 'GateTrack'}
                      </span>
                    </td>
                    <td className="font-mono-tech tabular-nums" style={{ fontWeight: 700 }}>
                      {formatMinutes(item.durationMinutes)}
                    </td>
                    <td>
                      {item.deletable ? (
                        <ActionButton
                          size="sm"
                          status="red"
                          disabled={deletingId === item.id}
                          aria-label={`Delete ${item.title} stopwatch session`}
                          onClick={() => void handleDeleteSession(item)}
                        >
                          <Trash2 size={12} aria-hidden="true" />
                          Delete
                        </ActionButton>
                      ) : (
                        <span className="font-mono-tech text-dim" style={{ fontSize: '11px' }} title="Managed in TickTick Effort">
                          —
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
