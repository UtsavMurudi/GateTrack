import React, { useCallback, useEffect, useId, useMemo, useState } from 'react';
import type {
  ComparisonBucket,
  DaySessionLogItem,
  PeriodComparison,
  RidgelineWeekRow,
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
  onNotify: (message: string, tone?: 'olive' | 'amber' | 'cobalt' | 'red') => void;
}

type ComparisonMode = 'week' | 'month';

const BLOCK_KIND_LABELS: Record<string, string> = {
  lecture: 'Lecture',
  dpp: 'DPP',
  pyq: 'PYQ',
  revision: 'Revision',
};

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
  onNotify,
}) => {
  const [date, setDate] = useState(today);
  const [clockRange, setClockRange] = useState<StudyClockRange>('week');
  const [compMode, setCompMode] = useState<ComparisonMode>('week');
  const [report, setReport] = useState<StudyClockResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [hoveredHour, setHoveredHour] = useState<number | null>(null);
  const [hoveredBucket, setHoveredBucket] = useState<ComparisonBucket | null>(null);
  const [hoveredRidge, setHoveredRidge] = useState<{ week: RidgelineWeekRow; hour: number } | null>(null);
  const [tapeHover, setTapeHover] = useState<TapeSelection | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const hatchId = useId();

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

  const handleReload = async () => {
    await loadReport(date, clockRange);
    onNotify('Reloaded GateTrack study report.', 'cobalt');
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

  // Single GateTrack source — full-height crisp emerald bars on the 12a-12a tape.

  // Full-width Last.fm-style paired bar chart (previous left, current right)
  const renderComparisonChart = (comp: PeriodComparison) => {
    const svgW = 820;
    const svgH = 264;
    const padL = 8;
    const padR = 88;
    const padT = 18;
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
    const barW = Math.min(34, Math.max(16, groupW * 0.34));
    const pairGap = 4;

    const yBest = comp.bestMinutes > 0 ? yFor(comp.bestMinutes) : null;
    const yAvg = comp.avgMinutes > 0 ? yFor(comp.avgMinutes) : null;
    const closeLines = yBest !== null && yAvg !== null && Math.abs(yAvg - yBest) < 16;
    const avgLabelY = yAvg !== null ? (closeLines ? Math.min(padT + plotH - 4, yAvg + 13) : yAvg) : null;

    return (
      <svg
        viewBox={`0 0 ${svgW} ${svgH}`}
        width="100%"
        style={{ display: 'block', maxHeight: '280px' }}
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

        {/* Paired vertical bars: Previous (left, muted maroon), Current (right, bright coral-red) */}
        {comp.buckets.map((b, i) => {
          const gx = padL + i * groupW;
          const cx = gx + groupW / 2;
          const curH = b.currentMinutes > 0 ? Math.max(3, (b.currentMinutes / maxVal) * plotH) : 0;
          const prevH = b.previousMinutes > 0 ? Math.max(3, (b.previousMinutes / maxVal) * plotH) : 0;
          const prevX = cx - barW - pairGap / 2;
          const curX = cx + pairGap / 2;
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

  // Exact Last.fm 24-slice solid circular clock wheel:
  // Each wedge is a flat solid color based on time-of-day (midnight = deepest cobalt #0066ff,
  // 6 AM / 6 PM = mid sky #63acff, noon = palest ice-blue #c6e2ff).
  const renderListeningClock = () => {
    const size = 256;
    const cx = size / 2;
    const cy = size / 2;
    const innerR = 46;
    const outerMaxR = 122;
    const hourly = report?.hourlyMinutes ?? Array.from({ length: 24 }, () => 0);

    const lerp = (a: number, b: number, t: number) => Math.round(a + (b - a) * t);
    const hourColor = (h: number): string => {
      // Smooth symmetric cosine curve: 1.0 at 00:00 (midnight), 0.5 at 06:00/18:00, 0.0 at 12:00 (noon).
      const t = (1 + Math.cos(((h + 0.5) / 24) * 2 * Math.PI)) / 2;
      // Interpolate #c6e2ff (198,226,255) -> #63acff (99,172,255) -> #0066ff (0,102,255)
      if (t <= 0.5) {
        const u = t * 2;
        return `rgb(${lerp(198, 99, u)}, ${lerp(226, 172, u)}, 255)`;
      }
      const u = (t - 0.5) * 2;
      return `rgb(${lerp(99, 0, u)}, ${lerp(172, 102, u)}, 255)`;
    };

    return (
      <svg
        viewBox={`0 0 ${size} ${size}`}
        width="100%"
        style={{ maxWidth: '308px', display: 'block' }}
        role="img"
        aria-label="24-hour radial study clock showing minutes studied in each hour"
      >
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

        {/* Active slices colored by exact Last.fm time-of-day cosine sweep */}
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
              <path
                d={annularWedgePath(cx, cy, innerR, outerMaxR, startDeg, endDeg)}
                fill="transparent"
              />
              {mins > 0 && (
                <path
                  d={annularWedgePath(cx, cy, innerR, outerR, startDeg, endDeg)}
                  fill={hourColor(h)}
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

  // Serene Last.fm Playback 52-week ridgeline SVG:
  // Whisper-thin muted resting strokes, calmer peaks (no wireframe pileup),
  // subtle visual smoothing (hover dot + readout stay 100% exact raw minutes).
  const renderRidgeline = (data: StudyClockResponse) => {
    const weeks = data.ridgelineWeeks ?? [];
    if (weeks.length === 0) return null;

    const svgW = 460;
    const padL = 32;
    const padR = 32;
    const padT = 56; // room for floating 2-line hover label above Week 1
    const rowStep = 7.8;
    const peakAmp = 28;
    const padB = 34;
    const plotW = svgW - padL - padR;
    const plotBottom = padT + (weeks.length - 1) * rowStep;
    const svgH = plotBottom + padB;

    const hasEarlyHours = weeks.some((w) =>
      w.hourlyMinutes.slice(0, 6).some((m) => m > 0),
    );
    const startH = hasEarlyHours ? 0 : 6;
    const endH = 23;
    const hourCount = endH - startH + 1;

    const maxHour = Math.max(
      ...weeks.flatMap((w) => w.hourlyMinutes.slice(startH, endH + 1)),
      60,
    );
    const xForHour = (h: number) => padL + ((h - startH) / Math.max(1, hourCount - 1)) * plotW;
    const yForPoint = (baseY: number, mins: number) =>
      baseY - (mins > 0 ? Math.max(1.5, (mins / maxHour) * peakAmp) : 0);

    // Light 3-tap kernel strictly for serene visual contour; never alters raw displayed data.
    const smoothValue = (arr: number[], h: number): number => {
      const prev = h > startH ? (arr[h - 1] ?? 0) : 0;
      const cur = arr[h] ?? 0;
      const next = h < endH ? (arr[h + 1] ?? 0) : 0;
      return prev * 0.18 + cur * 0.64 + next * 0.18;
    };

    const buildRidgePolyline = (w: RidgelineWeekRow, baseY: number): string => {
      const pts: Array<{ x: number; y: number }> = [];
      for (let h = startH; h <= endH; h += 1) {
        const val = w.totalMinutes > 0 ? smoothValue(w.hourlyMinutes, h) : 0;
        const y = baseY - (val > 0.5 ? Math.max(1.2, (val / maxHour) * peakAmp) : 0);
        pts.push({ x: xForHour(h), y });
      }
      if (pts.length === 0) return '';
      let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
      for (let i = 1; i < pts.length; i += 1) {
        const p0 = pts[i - 1];
        const p1 = pts[i];
        const midX = (p0.x + p1.x) / 2;
        d += ` C ${midX.toFixed(1)} ${p0.y.toFixed(1)}, ${midX.toFixed(1)} ${p1.y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
      }
      return d;
    };

    const buildRidgeClosed = (w: RidgelineWeekRow, baseY: number): string =>
      `${buildRidgePolyline(w, baseY)} L ${xForHour(endH).toFixed(1)} ${baseY.toFixed(1)} L ${xForHour(startH).toFixed(1)} ${baseY.toFixed(1)} Z`;

    const axisLabels = hasEarlyHours
      ? [
          { h: 2, text: '2 AM', anchor: 'middle' as const },
          { h: 8, text: '8 AM', anchor: 'middle' as const },
          { h: 14, text: '2 PM', anchor: 'middle' as const },
          { h: 20, text: '8 PM', anchor: 'middle' as const },
        ]
      : [
          { h: 6, text: '6 AM', anchor: 'start' as const },
          { h: 10, text: '10 AM', anchor: 'middle' as const },
          { h: 14, text: '2 PM', anchor: 'middle' as const },
          { h: 18, text: '6 PM', anchor: 'middle' as const },
          { h: 22, text: '10 PM', anchor: 'middle' as const },
        ];

    const handlePointerMove = (w: RidgelineWeekRow) => (e: React.MouseEvent<SVGGElement>) => {
      const svg = e.currentTarget.ownerSVGElement;
      if (!svg) return;
      const rect = svg.getBoundingClientRect();
      const viewX = ((e.clientX - rect.left) / rect.width) * svgW;
      const rawH = startH + Math.round(((viewX - padL) / plotW) * (hourCount - 1));
      const hour = Math.max(startH, Math.min(endH, rawH));
      setHoveredRidge({ week: w, hour });
    };

    const activeRidge = hoveredRidge;
    const activeIdx = activeRidge ? activeRidge.week.weekNumber - 1 : -1;
    const activeBaseY = activeIdx >= 0 ? padT + activeIdx * rowStep : 0;
    const activeMins = activeRidge ? activeRidge.week.hourlyMinutes[activeRidge.hour] ?? 0 : 0;
    const activeSmooth = activeRidge && activeRidge.week.totalMinutes > 0
      ? smoothValue(activeRidge.week.hourlyMinutes, activeRidge.hour)
      : 0;
    const activeX = activeRidge ? xForHour(activeRidge.hour) : 0;
    const activeY = activeRidge
      ? activeSmooth > 0.5
        ? activeBaseY - Math.max(1.2, (activeSmooth / maxHour) * peakAmp)
        : yForPoint(activeBaseY, 0)
      : 0;
    const labelAnchorX = Math.max(padL + 40, Math.min(svgW - padR - 40, activeX));
    const labelAnchorY = Math.max(30, activeY - 12);

    return (
      <div className="rpt-tape-scroll" style={{ width: '100%' }}>
        <div style={{ minWidth: '340px' }}>
          <svg
            viewBox={`0 0 ${svgW} ${svgH}`}
            width="100%"
            style={{ display: 'block', maxWidth: '460px', margin: '0 auto' }}
            role="img"
            aria-label="52-week hourly study ridgeline chart"
            onMouseLeave={() => setHoveredRidge(null)}
          >
            {/* Base 52 serene occluded ridgelines */}
            {weeks.map((w, idx) => {
              const baseY = padT + idx * rowStep;
              const hasHover = activeRidge !== null;

              return (
                <g
                  key={w.weekStart}
                  className="rpt-ridge-row"
                  tabIndex={0}
                  role="button"
                  aria-label={`${w.label} (${w.rangeLabel}): ${formatMinutes(w.totalMinutes)}`}
                  onMouseEnter={handlePointerMove(w)}
                  onMouseMove={handlePointerMove(w)}
                  onFocus={() => setHoveredRidge({ week: w, hour: Math.max(startH, w.peakHour ?? 14) })}
                  onBlur={() => setHoveredRidge(null)}
                >
                  {/* Silent fill polygon occludes weeks behind without drawing a bottom return baseline */}
                  <path
                    d={buildRidgeClosed(w, baseY)}
                    fill="var(--bg-canvas)"
                    stroke="none"
                  />
                  {/* Open ridge crest line only — pure floating contour */}
                  <path
                    d={buildRidgePolyline(w, baseY)}
                    fill="none"
                    stroke="var(--text-primary)"
                    strokeOpacity={hasHover ? 0.28 : w.totalMinutes > 0 ? 0.62 : 0.22}
                    strokeWidth={1.0}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                  <rect
                    x={padL}
                    y={baseY - rowStep * 0.6}
                    width={plotW}
                    height={rowStep}
                    fill="transparent"
                  />
                </g>
              );
            })}

            {/* Unoccluded bold white highlight overlay for the hovered ridge + point circle + floating label */}
            {activeRidge && (
              <g pointerEvents="none">
                <path
                  d={buildRidgePolyline(activeRidge.week, activeBaseY)}
                  fill="none"
                  stroke="var(--text-primary)"
                  strokeWidth={1.9}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
                <circle
                  cx={activeX}
                  cy={activeY}
                  r={4}
                  fill="var(--bg-canvas)"
                  stroke="var(--text-primary)"
                  strokeWidth={1.6}
                />
                <text
                  x={labelAnchorX}
                  y={labelAnchorY - 14}
                  textAnchor="middle"
                  fontFamily="var(--font-mono)"
                  fontSize={10.5}
                  fontWeight={400}
                  fill="var(--text-secondary)"
                  stroke="var(--bg-canvas)"
                  strokeWidth={4}
                  paintOrder="stroke fill"
                >
                  {activeRidge.week.label}, {formatHourStart(activeRidge.hour)}
                </text>
                <text
                  x={labelAnchorX}
                  y={labelAnchorY}
                  textAnchor="middle"
                  fontFamily="var(--font-mono)"
                  fontSize={11.5}
                  fontWeight={700}
                  fill="var(--text-primary)"
                  stroke="var(--bg-canvas)"
                  strokeWidth={4}
                  paintOrder="stroke fill"
                >
                  {formatMinutes(activeMins)}
                </text>
              </g>
            )}

            {/* Hourly ticks across active window */}
            {Array.from({ length: hourCount }, (_, idx) => {
              const h = startH + idx;
              const x = xForHour(h);
              const isMajor = axisLabels.some((lbl) => lbl.h === h);
              const isActiveTick = activeRidge?.hour === h;
              return (
                <line
                  key={`rtick-${h}`}
                  x1={x}
                  y1={plotBottom + 10}
                  x2={x}
                  y2={plotBottom + (isActiveTick ? 18 : isMajor ? 16 : 13)}
                  stroke={isActiveTick ? 'var(--text-primary)' : 'var(--surface-line)'}
                  strokeOpacity={isActiveTick ? 1 : isMajor ? 0.72 : 0.32}
                  strokeWidth={isActiveTick ? 1.5 : 1}
                />
              );
            })}
            {axisLabels.map(({ h, text, anchor }) => (
              <text
                key={`rlbl-${h}`}
                x={xForHour(h)}
                y={plotBottom + 30}
                textAnchor={anchor}
                fontFamily="var(--font-mono)"
                fontSize={10}
                fontWeight={500}
                fill="var(--text-tertiary)"
              >
                {text}
              </text>
            ))}
          </svg>
        </div>
      </div>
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
      detail: `${formatMinutes(iv.durationMinutes)} · ${iv.subjectCode ? `${iv.subjectCode} · ` : ''}${iv.title}`,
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
                m === 0 || m === 1440
                  ? '12 AM'
                  : m === 720
                    ? '12 PM'
                    : m < 720
                      ? `${m / 60} AM`
                      : `${(m - 720) / 60} PM`;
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

            {data.intervals.map((iv) => {
              const x = xForMin(iv.startMinute);
              const w = Math.max(3, xForMin(iv.endMinute) - x);
              return (
                <rect
                  key={iv.id}
                  x={x}
                  y={24}
                  width={w}
                  height={52}
                  fill="var(--rpt-sw)"
                  fillOpacity={0.92}
                  stroke="var(--bg-canvas)"
                  strokeWidth={0.75}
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

  const selectedDayBucket = report?.weekComparison.buckets.find((b) => b.date === report.date) ?? null;
  const selectedDayCur = selectedDayBucket?.currentMinutes ?? report?.dayStudiedMinutes ?? 0;
  const selectedDayPrev = selectedDayBucket?.previousMinutes ?? 0;
  const selectedDayDeltaPct =
    selectedDayPrev > 0 ? Math.round(((selectedDayCur - selectedDayPrev) / selectedDayPrev) * 100) : null;
  const selectedDayLabel = report
    ? report.date === report.today
      ? 'Today'
      : selectedDayBucket
        ? selectedDayBucket.label
        : formatDateShort(report.date)
    : 'Today';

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
              status="cobalt"
              disabled={loading}
              onClick={() => void handleReload()}
            >
              <RefreshCw size={12} aria-hidden="true" />
              Reload
            </ActionButton>
          </div>
        </div>

        <div className="rpt-facts-grid">
          <div className="rpt-fact-tile">
            <span className="rpt-fact-label">{selectedDayLabel}</span>
            <div className="rpt-fact-main">
              <span className="rpt-fact-value">
                {report ? formatMinutes(selectedDayCur) : '—'}
              </span>
              {report && (
                <span className={inlineDeltaClass(selectedDayCur, selectedDayPrev, selectedDayDeltaPct)}>
                  {inlineDeltaText(selectedDayCur, selectedDayPrev, selectedDayDeltaPct)}
                </span>
              )}
            </div>
            <span className="rpt-fact-vs">
              {report
                ? `vs. ${formatMinutes(selectedDayPrev)} (last ${selectedDayBucket?.key ?? 'wk'})`
                : 'Loading...'}
            </span>
          </div>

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
              <span className="rpt-swatch" style={{ background: 'var(--rpt-bar-prev)' }} />
              {compMode === 'week' ? 'Last week' : 'Last month'}
            </span>
            <span className="rpt-legend-item">
              <span className="rpt-swatch" style={{ background: 'var(--rpt-bar-cur)' }} />
              {compMode === 'week' ? 'This week' : 'This month'}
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
                      {compMode === 'week' ? 'Busiest day' : 'Busiest week'}
                    </span>
                    <span className="rpt-side-value">{busiestPeriodText}</span>
                  </div>
                  <div className="rpt-side-stat">
                    <span className="rpt-side-label">
                      {compMode === 'week' ? 'Best day total' : 'Best week total'}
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
                      {compMode === 'week' ? 'Daily average' : 'Weekly average'}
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

              {(hoveredBucket || compMode === 'week') && (
                <div className="rpt-inline-readout">
                  {hoveredBucket ? (
                    <>
                      <strong>{hoveredBucket.label}</strong> ({hoveredBucket.detailLabel}) ·{' '}
                      <strong>{formatMinutes(hoveredBucket.currentMinutes)}</strong> vs{' '}
                      {formatMinutes(hoveredBucket.previousMinutes)} ({formatSignedMinutes(hoveredBucket.deltaMinutes)})
                    </>
                  ) : (
                    'Click any day bar for its day tape.'
                  )}
                </div>
              )}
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
                className="rpt-clock-tip"
                align="end"
                placement="below"
                label="About clock range"
                text={'WEEK: Selected Mon–Sun week\n30D: Last 30 days\nALL: All logged sessions'}
              />
            </div>
          </div>

          <div className="rpt-legend">
            <span className="rpt-legend-item">
              <span>12 PM</span>
              <span
                style={{
                  display: 'inline-block',
                  width: '56px',
                  height: '7px',
                  background: 'linear-gradient(90deg, #c6e2ff, #63acff, #0066ff)',
                }}
              />
              <span>12 AM</span>
            </span>
          </div>

          {loading && !report ? (
            <div className="rpt-skel" style={{ height: '240px' }} />
          ) : (
            <>
              <div className="rpt-clock-body">
                <div className="rpt-clock-wrap">{renderListeningClock()}</div>
                <div className="rpt-clock-stats-row">
                  <div className="rpt-side-stat">
                    <span className="rpt-side-label">
                      {hoveredHour !== null ? 'Selected hour' : 'Busiest hour'}
                    </span>
                    <span className="rpt-side-value" style={{ fontSize: '24px' }}>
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
                    <span className="rpt-side-value" style={{ fontSize: '24px' }}>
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
                      <span
                        className="rpt-side-value"
                        style={{ fontSize: '18px', whiteSpace: 'normal', lineHeight: 1.2 }}
                      >
                        {report.chronotype.toUpperCase()}
                      </span>
                      {report.chronotypeNote && (
                        <span className="rpt-side-sub">{report.chronotypeNote}</span>
                      )}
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

      {/* Last.fm Playback / 52-Week Hourly Ridgeline */}
      <section className="rpt-divider-section" aria-label="Yearly study ridgeline">
        <div className="rpt-section-head">
          <div className="flex-row gap-2" style={{ alignItems: 'center' }}>
            <h3 className="rpt-section-title">Playback · 52-Week Ridgeline</h3>
            <InfoTip
              className="rpt-clock-tip"
              align="start"
              placement="below"
              label="How to read the ridgeline"
              text={'Each line = 1 week (Week 1 top → Week 52 bottom)\nDefault window: 6 AM → 12 AM (18 waking hours)\nAuto-expands to 12 AM–12 AM if you study overnight'}
            />
          </div>
          {report && (
            <span className="font-mono-tech text-secondary tabular-nums" style={{ fontSize: '11px', whiteSpace: 'nowrap' }}>
              {formatMinutes(report.ridgelineYearTotalMinutes)} studied ·{' '}
              <strong className="text-bright">{report.ridgelineActiveWeeks} / 52</strong> weeks active
            </span>
          )}
        </div>

        {loading && !report ? (
          <div className="rpt-skel" style={{ height: '320px' }} />
        ) : report ? (
          <div className="rpt-playback-wrap">
            <p className="rpt-ridge-headline">
              {report.ridgelinePeakHour !== null ? (
                <>
                  Your favourite time to study was{' '}
                  <strong>{formatHourStart(report.ridgelinePeakHour)}</strong>
                </>
              ) : (
                'Start a stopwatch run to shape your year'
              )}
            </p>
            {renderRidgeline(report)}
            <div className="rpt-inline-readout" style={{ textAlign: 'center' }}>
              {hoveredRidge ? (
                <>
                  <strong>{hoveredRidge.week.label}</strong> ({hoveredRidge.week.rangeLabel}) · Week total{' '}
                  <strong>{formatMinutes(hoveredRidge.week.totalMinutes)}</strong>
                </>
              ) : (
                'Hover along any week line to inspect each hour.'
              )}
            </div>
          </div>
        ) : null}
      </section>

      {/* Full 12:00 AM -> 12:00 AM Timing Tape */}
      <section className="rpt-divider-section" aria-label="Full day timing tape">
        <div className="rpt-section-head">
          <h3 className="rpt-section-title">
            Full Day · {formatDateShort(date)} (12:00 AM – 12:00 AM)
          </h3>
          {report && (
            <span className="font-mono-tech text-secondary tabular-nums" style={{ fontSize: '11px', whiteSpace: 'nowrap' }}>
              6 AM–12 AM gap:{' '}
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
              No stopwatch sessions on {formatDateShort(date)}. Start any block&apos;s stopwatch in Timetable (runs ≥ 60s save automatically).
            </span>
          </div>
        ) : (
          <div className="ui-table-wrap">
            <table className="ui-table">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Title</th>
                  <th>Subject</th>
                  <th>Type</th>
                  <th>Duration</th>
                  <th style={{ width: '90px' }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {report.dayLog.map((item) => (
                  <tr key={`${item.id}:${item.startMinute}`}>
                    <td className="font-mono-tech tabular-nums" style={{ whiteSpace: 'nowrap' }}>
                      {formatTimeInOffset(item.startTime, timezoneOffset)} –{' '}
                      {formatTimeInOffset(item.endTime, timezoneOffset)}
                    </td>
                    <td className="text-bright" style={{ fontWeight: 600 }}>
                      {item.title}
                    </td>
                    <td className="font-mono-tech text-muted">{item.subjectCode ?? '—'}</td>
                    <td>
                      <span className="badge badge-olive">
                        {BLOCK_KIND_LABELS[item.kind ?? 'lecture'] ?? 'Lecture'}
                      </span>
                    </td>
                    <td className="font-mono-tech tabular-nums" style={{ fontWeight: 700 }}>
                      {formatMinutes(item.durationMinutes)}
                    </td>
                    <td>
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
