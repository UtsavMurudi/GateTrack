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
import { ActionButton, FieldInput, InfoTip, PanelFrame, StatusDot, SurfaceCard } from './ui';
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

function formatMinuteOfDay(minute: number): string {
  const clamped = Math.max(0, Math.min(1440, Math.round(minute)));
  if (clamped === 1440) return '12:00 AM';
  const h24 = Math.floor(clamped / 60);
  const m = clamped % 60;
  const suffix = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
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

function deltaBadgeText(p: PeriodComparison): string {
  if (p.currentTotalMinutes === 0 && p.previousTotalMinutes === 0) return 'NO DATA';
  if (p.deltaPct === null) return 'NEW';
  return `${p.deltaPct > 0 ? '+' : p.deltaPct < 0 ? '−' : ''}${Math.abs(p.deltaPct)}%`;
}

function deltaBadgeClass(p: PeriodComparison): string {
  if (p.deltaPct === null) return 'rpt-delta-tag rpt-delta-flat';
  if (p.deltaPct > 0) return 'rpt-delta-tag rpt-delta-up';
  if (p.deltaPct < 0) return 'rpt-delta-tag rpt-delta-down';
  return 'rpt-delta-tag rpt-delta-flat';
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
  kind: 'interval' | 'gap' | 'marker';
  label: string;
  detail: string;
  tone: 'tt' | 'sw' | 'gap' | 'pin';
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

  const loadReport = useCallback(
    async (targetDate: string, targetRange: StudyClockRange) => {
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
    },
    [],
  );

  useEffect(() => {
    void loadReport(date, clockRange);
  }, [date, clockRange, loadReport]);

  const handleRefresh60d = async () => {
    if (!ticktickConfigured) {
      await loadReport(date, clockRange);
      onNotify('Reloaded local study log. Configure TickTick token in Settings to pull 60-day stopwatch history.', 'cobalt');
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

  // Radial 24h polar clock geometry
  const clockMax = useMemo(() => {
    if (!report) return 60;
    return Math.max(...report.hourlyMinutes, 30);
  }, [report]);

  const activeHour = hoveredHour ?? report?.peakHour ?? null;
  const activeHourMinutes = activeHour !== null && report ? report.hourlyMinutes[activeHour] ?? 0 : 0;
  const activeHourShare =
    report && report.clockTotalMinutes > 0
      ? Math.round((activeHourMinutes / report.clockTotalMinutes) * 100)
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
      if (!overlapsOtherSource) {
        return { iv, y: 24, h: 52 };
      }
      return iv.source === 'ticktick' ? { iv, y: 24, h: 25 } : { iv, y: 51, h: 25 };
    });
  }, [report]);

  // Comparison SVG geometry
  const renderComparisonChart = (comp: PeriodComparison) => {
    const svgW = 560;
    const svgH = 228;
    const padL = 8;
    const padR = 108; // room for BEST / AVG right-edge pills
    const padT = 22;
    const padB = 34;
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
    const barW = Math.min(26, Math.max(12, groupW * 0.34));
    const pairGap = 3;

    const yBest = comp.bestMinutes > 0 ? yFor(comp.bestMinutes) : null;
    const yAvg = comp.avgMinutes > 0 ? yFor(comp.avgMinutes) : null;
    const avgTooCloseToBest = yBest !== null && yAvg !== null && Math.abs(yAvg - yBest) < 18;
    const avgLabelY = yAvg !== null ? (avgTooCloseToBest ? Math.min(padT + plotH - 4, yAvg + 15) : yAvg) : null;

    return (
      <svg
        viewBox={`0 0 ${svgW} ${svgH}`}
        width="100%"
        style={{ display: 'block', maxHeight: '240px' }}
        role="img"
        aria-label={`${compMode === 'week' ? 'Weekly' : 'Monthly'} study time comparison bar chart`}
      >
        {/* Subtle horizontal reference gridlines */}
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
              strokeOpacity={frac === 0 ? 0.55 : 0.16}
              strokeWidth={1}
            />
          );
        })}

        {/* Paired vertical bars */}
        {comp.buckets.map((b, i) => {
          const gx = padL + i * groupW;
          const cx = gx + groupW / 2;
          const prevH = b.previousMinutes > 0 ? Math.max(3, (b.previousMinutes / maxVal) * plotH) : 0;
          const curH = b.currentMinutes > 0 ? Math.max(3, (b.currentMinutes / maxVal) * plotH) : 0;
          const prevX = cx - barW - pairGap / 2;
          const curX = cx + pairGap / 2;
          const isBest = comp.bestMinutes > 0 && b.currentMinutes === comp.bestMinutes && b.key === comp.bestLabel;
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
                x={gx + 2}
                y={padT - 4}
                width={Math.max(10, groupW - 4)}
                height={plotH + 30}
                fill={isHovered ? 'var(--bg-hover)' : 'transparent'}
                stroke="none"
              />
              {/* Previous period bar (left, outlined) */}
              {prevH > 0 ? (
                <rect
                  x={prevX}
                  y={padT + plotH - prevH}
                  width={barW}
                  height={prevH}
                  rx={1}
                  fill="var(--rpt-prior-fill)"
                  stroke="var(--rpt-prior-stroke)"
                  strokeWidth={1}
                />
              ) : (
                <rect
                  x={prevX}
                  y={padT + plotH - 2}
                  width={barW}
                  height={2}
                  fill="var(--surface-line)"
                  fillOpacity={0.25}
                />
              )}
              {/* Current period bar (right, solid) */}
              {curH > 0 ? (
                <>
                  <rect
                    x={curX}
                    y={padT + plotH - curH}
                    width={barW}
                    height={curH}
                    rx={1}
                    fill="var(--rpt-tt)"
                    fillOpacity={b.isFuture ? 0.35 : 0.95}
                  />
                  {isBest && (
                    <>
                      <rect
                        x={curX}
                        y={padT + plotH - curH}
                        width={barW}
                        height={3}
                        fill="var(--rpt-best-fill)"
                      />
                      <circle
                        cx={curX + barW / 2}
                        cy={padT + plotH - curH - 6}
                        r={3}
                        fill="var(--rpt-best-fill)"
                        stroke="var(--bg-canvas)"
                        strokeWidth={1}
                      />
                    </>
                  )}
                </>
              ) : (
                <rect
                  x={curX}
                  y={padT + plotH - 2}
                  width={barW}
                  height={2}
                  fill="var(--surface-line)"
                  fillOpacity={b.isFuture ? 0.14 : 0.35}
                />
              )}

              {/* X-axis label */}
              <text
                x={cx}
                y={padT + plotH + 16}
                textAnchor="middle"
                fontFamily="var(--font-mono)"
                fontSize={10.5}
                fontWeight={isSelectedDay || b.isToday ? 700 : 500}
                fill={isSelectedDay || b.isToday ? 'var(--text-primary)' : 'var(--text-tertiary)'}
              >
                {b.label}
              </text>
              {isSelectedDay && (
                <rect
                  x={cx - 12}
                  y={padT + plotH + 21}
                  width={24}
                  height={2}
                  fill="var(--rpt-tt)"
                />
              )}
            </g>
          );
        })}

        {/* AVG dashed reference line */}
        {yAvg !== null && avgLabelY !== null && (
          <g pointerEvents="none">
            <line
              x1={padL}
              y1={yAvg}
              x2={padL + plotW + 6}
              y2={yAvg}
              stroke="var(--rpt-avg-line)"
              strokeDasharray="5 4"
              strokeWidth={1.25}
            />
            <rect
              x={padL + plotW + 6}
              y={avgLabelY - 9}
              width={98}
              height={18}
              fill="var(--rpt-avg-fill)"
              stroke="var(--rpt-avg-line)"
              strokeWidth={1}
            />
            <text
              x={padL + plotW + 55}
              y={avgLabelY + 3.5}
              textAnchor="middle"
              fontFamily="var(--font-mono)"
              fontSize={9.5}
              fontWeight={700}
              fill="var(--rpt-avg-ink)"
            >
              AVG {formatMinutes(comp.avgMinutes)}
            </text>
          </g>
        )}

        {/* BEST dotted reference line */}
        {yBest !== null && (
          <g pointerEvents="none">
            <line
              x1={padL}
              y1={yBest}
              x2={padL + plotW + 6}
              y2={yBest}
              stroke="var(--rpt-best-line)"
              strokeDasharray="2 3"
              strokeWidth={1.25}
            />
            <rect
              x={padL + plotW + 6}
              y={yBest - 9}
              width={98}
              height={18}
              fill="var(--rpt-best-fill)"
              stroke="var(--rpt-best-ink)"
              strokeWidth={0.75}
            />
            <text
              x={padL + plotW + 55}
              y={yBest + 3.5}
              textAnchor="middle"
              fontFamily="var(--font-mono)"
              fontSize={9.5}
              fontWeight={700}
              fill="var(--rpt-best-ink)"
            >
              BEST {formatMinutes(comp.bestMinutes)}
            </text>
          </g>
        )}
      </svg>
    );
  };

  // Radial 24h Study Clock SVG
  const renderPolarClock = () => {
    const size = 340;
    const cx = size / 2;
    const cy = size / 2;
    const innerR = 66;
    const outerMaxR = 118;
    const labelR = 148;
    const hourly = report?.hourlyMinutes ?? Array.from({ length: 24 }, () => 0);

    return (
      <svg
        viewBox={`0 0 ${size} ${size}`}
        width="100%"
        style={{ maxWidth: '308px', display: 'block' }}
        role="img"
        aria-label="24-hour radial study clock showing minutes studied in each hour of the day"
      >
        {/* Concentric guide rings */}
        {[0.33, 0.66, 1].map((frac) => (
          <circle
            key={frac}
            cx={cx}
            cy={cy}
            r={innerR + (outerMaxR - innerR) * frac}
            fill="none"
            stroke="var(--surface-line)"
            strokeOpacity={frac === 1 ? 0.42 : 0.22}
            strokeDasharray={frac === 1 ? undefined : '2 3'}
            strokeWidth={1}
          />
        ))}
        <circle
          cx={cx}
          cy={cy}
          r={innerR}
          fill="var(--bg-container)"
          stroke="var(--surface-line)"
          strokeOpacity={0.6}
          strokeWidth={1}
        />

        {/* Perimeter clock ticks (24h) */}
        {Array.from({ length: 24 }, (_, h) => {
          const angle = h * 15;
          const isMajor = h % 6 === 0;
          const isMid = h % 3 === 0;
          const r1 = outerMaxR + 2;
          const r2 = outerMaxR + (isMajor ? 8 : isMid ? 6 : 4);
          const p1 = polarToCartesian(cx, cy, r1, angle);
          const p2 = polarToCartesian(cx, cy, r2, angle);
          return (
            <line
              key={`tick-${h}`}
              x1={p1.x}
              y1={p1.y}
              x2={p2.x}
              y2={p2.y}
              stroke="var(--surface-line)"
              strokeOpacity={isMajor ? 0.9 : isMid ? 0.55 : 0.3}
              strokeWidth={isMajor ? 1.5 : 1}
            />
          );
        })}

        {/* Cardinal clock labels */}
        {[
          { h: 0, text: '12 AM' },
          { h: 6, text: '6 AM' },
          { h: 12, text: '12 PM' },
          { h: 18, text: '6 PM' },
        ].map(({ h, text }) => {
          const pt = polarToCartesian(cx, cy, labelR, h * 15);
          return (
            <text
              key={text}
              x={pt.x}
              y={pt.y + 3.5}
              textAnchor="middle"
              fontFamily="var(--font-mono)"
              fontSize={9.5}
              fontWeight={700}
              fill="var(--text-tertiary)"
            >
              {text}
            </text>
          );
        })}

        {/* 24 tapered radial vanes */}
        {hourly.map((mins, h) => {
          const startDeg = h * 15 + 0.75;
          const endDeg = (h + 1) * 15 - 0.75;
          const isPeak = report?.peakHour === h && mins > 0;
          const ratio = mins > 0 ? mins / clockMax : 0;
          const outerR = mins > 0 ? innerR + Math.max(8, ratio * (outerMaxR - innerR)) : innerR + 3;
          const fill =
            mins <= 0
              ? 'var(--surface-line)'
              : isPeak
                ? 'var(--rpt-best-fill)'
                : ratio > 0.75
                  ? 'var(--rpt-tt)'
                  : ratio > 0.35
                    ? 'var(--rpt-tt-mid)'
                    : 'var(--rpt-tt-low)';
          const dimmed = hoveredHour !== null && hoveredHour !== h;

          return (
            <g
              key={`vane-${h}`}
              className="rpt-clock-vane"
              tabIndex={0}
              role="button"
              aria-label={`${formatHourRange(h)}: ${formatMinutes(mins)}`}
              style={{ opacity: dimmed ? 0.42 : 1 }}
              onMouseEnter={() => setHoveredHour(h)}
              onMouseLeave={() => setHoveredHour(null)}
              onFocus={() => setHoveredHour(h)}
              onBlur={() => setHoveredHour(null)}
            >
              <path
                d={annularWedgePath(cx, cy, innerR + 1, outerR, startDeg, endDeg)}
                fill={fill}
                fillOpacity={mins <= 0 ? 0.25 : 0.96}
                stroke={isPeak ? 'var(--rpt-best-ink)' : 'none'}
                strokeWidth={isPeak ? 0.6 : 0}
              />
              {isPeak && (
                <circle
                  cx={polarToCartesian(cx, cy, outerMaxR + 10, h * 15 + 7.5).x}
                  cy={polarToCartesian(cx, cy, outerMaxR + 10, h * 15 + 7.5).y}
                  r={2.5}
                  fill="var(--rpt-best-line)"
                />
              )}
            </g>
          );
        })}

        {/* Center dial readout */}
        <text
          x={cx}
          y={cy - 20}
          textAnchor="middle"
          fontFamily="var(--font-mono)"
          fontSize={9}
          fontWeight={700}
          letterSpacing="0.08em"
          fill="var(--text-tertiary)"
        >
          {hoveredHour !== null ? 'SELECTED HOUR' : 'PEAK HOUR'}
        </text>
        <text
          x={cx}
          y={cy + 2}
          textAnchor="middle"
          fontFamily="var(--font-mono)"
          fontSize={activeHour !== null ? 14 : 13}
          fontWeight={700}
          fill="var(--text-primary)"
        >
          {activeHour !== null ? formatHourRange(activeHour) : 'No data yet'}
        </text>
        <text
          x={cx}
          y={cy + 19}
          textAnchor="middle"
          fontFamily="var(--font-mono)"
          fontSize={10.5}
          fill="var(--text-secondary)"
        >
          {activeHour !== null
            ? `${formatMinutes(activeHourMinutes)} · ${activeHourShare}%`
            : 'Start studying'}
        </text>
        {hoveredHour === null && report?.chronotype && (
          <g>
            <rect
              x={cx - 40}
              y={cy + 28}
              width={80}
              height={17}
              fill="var(--control-fill)"
              stroke="var(--surface-line)"
              strokeWidth={1}
            />
            <text
              x={cx}
              y={cy + 40}
              textAnchor="middle"
              fontFamily="var(--font-mono)"
              fontSize={9}
              fontWeight={700}
              letterSpacing="0.05em"
              fill="var(--text-primary)"
            >
              {report.chronotype.toUpperCase()}
            </text>
          </g>
        )}
      </svg>
    );
  };

  // Full 12:00 AM -> 12:00 AM timing tape SVG
  const renderTimingTape = (data: StudyClockResponse) => {
    const svgW = 960;
    const svgH = 104;
    const padX = 18;
    const trackW = svgW - padX * 2;
    const xForMin = (m: number) => padX + (Math.max(0, Math.min(1440, m)) / 1440) * trackW;

    const selectGap = (g: StudyClockGap): TapeSelection => ({
      kind: 'gap',
      label: `${formatMinuteOfDay(g.startMinute)} – ${formatMinuteOfDay(g.endMinute)}`,
      detail: `${formatMinutes(g.durationMinutes)} · ${g.isFuture ? 'Remaining today' : 'Unstudied time'}`,
      tone: 'gap',
    });
    const selectInterval = (iv: StudyClockInterval): TapeSelection => ({
      kind: 'interval',
      label: `${formatMinuteOfDay(iv.startMinute)} – ${formatMinuteOfDay(iv.endMinute)}`,
      detail: `${formatMinutes(iv.durationMinutes)} · ${iv.subjectCode ? `${iv.subjectCode} · ` : ''}${iv.title} · ${iv.source === 'ticktick' ? 'TickTick' : 'GateTrack'}`,
      tone: iv.source === 'ticktick' ? 'tt' : 'sw',
    });
    const selectMarker = (mk: StudyClockMarker): TapeSelection => ({
      kind: 'marker',
      label: formatMinuteOfDay(mk.minute),
      detail: `Completed (${mk.kind})${mk.subjectCode ? ` · ${mk.subjectCode}` : ''} · ${mk.title} (no stopwatch)`,
      tone: 'pin',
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
                <line
                  x1="0"
                  y1="0"
                  x2="0"
                  y2="8"
                  stroke="var(--rpt-hatch)"
                  strokeWidth="2.5"
                />
              </pattern>
            </defs>

            {/* Ruler labels every 3h */}
            {[0, 180, 360, 540, 720, 900, 1080, 1260, 1440].map((m) => {
              const x = xForMin(m);
              const label =
                m === 0 || m === 1440
                  ? '12a'
                  : m === 720
                    ? '12p'
                    : m < 720
                      ? `${m / 60}a`
                      : `${(m - 720) / 60}p`;
              return (
                <g key={`ruler-${m}`}>
                  <line
                    x1={x}
                    y1={17}
                    x2={x}
                    y2={24}
                    stroke="var(--surface-line)"
                    strokeWidth={1}
                  />
                  <text
                    x={x}
                    y={12}
                    textAnchor={m === 0 ? 'start' : m === 1440 ? 'end' : 'middle'}
                    fontFamily="var(--font-mono)"
                    fontSize={10}
                    fontWeight={600}
                    fill="var(--text-tertiary)"
                  >
                    {label}
                  </text>
                </g>
              );
            })}

            {/* Minor 1h ticks */}
            {Array.from({ length: 25 }, (_, h) => {
              if (h % 3 === 0) return null;
              const x = xForMin(h * 60);
              return (
                <line
                  key={`minor-${h}`}
                  x1={x}
                  y1={20}
                  x2={x}
                  y2={24}
                  stroke="var(--surface-line)"
                  strokeOpacity={0.4}
                  strokeWidth={1}
                />
              );
            })}

            {/* Tape outer frame */}
            <rect
              x={padX}
              y={24}
              width={trackW}
              height={52}
              fill="var(--bg-canvas)"
              stroke="var(--surface-line)"
              strokeWidth={1}
            />

            {/* Unstudied / Future gap segments */}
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

            {/* Studied source segments */}
            {tapeLanes.map(({ iv, y, h }) => {
              const x = xForMin(iv.startMinute);
              const w = Math.max(3, xForMin(iv.endMinute) - x);
              const fill = iv.source === 'ticktick' ? 'var(--rpt-tt)' : 'var(--rpt-sw)';
              return (
                <g
                  key={iv.id}
                  style={{ cursor: 'pointer' }}
                  tabIndex={0}
                  role="button"
                  aria-label={`${iv.title}: ${formatMinuteOfDay(iv.startMinute)} to ${formatMinuteOfDay(iv.endMinute)}`}
                  onMouseEnter={() => setTapeHover(selectInterval(iv))}
                  onMouseLeave={() => setTapeHover(null)}
                  onFocus={() => setTapeHover(selectInterval(iv))}
                  onBlur={() => setTapeHover(null)}
                >
                  <rect x={x} y={y} width={w} height={h} fill={fill} fillOpacity={0.94} />
                  <rect x={x} y={y} width={w} height={2} fill="rgba(255,255,255,0.35)" />
                </g>
              );
            })}

            {/* NOW hairline on today */}
            {data.nowMinute !== null && data.date === data.today && (
              <g pointerEvents="none">
                <line
                  x1={xForMin(data.nowMinute)}
                  y1={16}
                  x2={xForMin(data.nowMinute)}
                  y2={82}
                  stroke="var(--rpt-best-line)"
                  strokeWidth={2}
                />
                <rect
                  x={Math.min(svgW - 44, Math.max(padX, xForMin(data.nowMinute) - 16))}
                  y={79}
                  width={32}
                  height={13}
                  fill="var(--rpt-best-fill)"
                />
                <text
                  x={Math.min(svgW - 28, Math.max(padX + 16, xForMin(data.nowMinute)))}
                  y={88.5}
                  textAnchor="middle"
                  fontFamily="var(--font-mono)"
                  fontSize={8.5}
                  fontWeight={700}
                  fill="var(--rpt-best-ink)"
                >
                  NOW
                </text>
              </g>
            )}

            {/* Separate completion-pin rail below the tape */}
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
                <g
                  key={mk.id}
                  style={{ cursor: 'pointer' }}
                  tabIndex={0}
                  role="button"
                  aria-label={`Completed ${mk.title} at ${formatMinuteOfDay(mk.minute)}`}
                  onMouseEnter={() => setTapeHover(selectMarker(mk))}
                  onMouseLeave={() => setTapeHover(null)}
                  onFocus={() => setTapeHover(selectMarker(mk))}
                  onBlur={() => setTapeHover(null)}
                >
                  <rect
                    x={cx - 4.5}
                    y={86.5}
                    width={9}
                    height={9}
                    transform={`rotate(45 ${cx} 91)`}
                    fill="var(--rpt-best-fill)"
                    stroke="var(--rpt-best-ink)"
                    strokeWidth={0.9}
                  />
                </g>
              );
            })}
          </svg>
        </div>
      </div>
    );
  };

  const defaultTapeSummary = report
    ? [
        `Studied ${formatMinutes(report.dayStudiedMinutes)} (${Math.round((report.dayStudiedMinutes / 1440) * 100)}%)`,
        `Unstudied elapsed ${formatMinutes(report.dayUnstudiedElapsedMinutes)}`,
        report.dayRemainingMinutes > 0 ? `Remaining ${formatMinutes(report.dayRemainingMinutes)}` : null,
        report.longestUnstudiedGap
          ? `Longest 24h gap ${formatMinuteOfDay(report.longestUnstudiedGap.startMinute)}–${formatMinuteOfDay(report.longestUnstudiedGap.endMinute)} (${formatMinutes(report.longestUnstudiedGap.durationMinutes)})`
          : null,
      ]
        .filter(Boolean)
        .join(' · ')
    : '';

  return (
    <div className="flex-col gap-4">
      {/* Brushed Steel Masthead */}
      <section className="metal-card rpt-masthead" aria-label="Study report summary">
        <div className="flex-col gap-2">
          <span
            className="font-mono-tech"
            style={{ fontSize: '11px', fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', opacity: 0.85 }}
          >
            STUDY LOGBOOK · WEEKLY &amp; MONTHLY
          </span>
          <h2 className="page-title-mono" style={{ margin: 0, color: 'inherit' }}>
            Study Reports
          </h2>
          <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center', marginTop: '4px' }}>
            <div style={{ width: '148px' }}>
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

        <div className="rpt-masthead-stat">
          <span className="font-mono-tech" style={{ fontSize: '10.5px', fontWeight: 700, letterSpacing: '0.08em', opacity: 0.82 }}>
            THIS WEEK {report ? `· ${report.weekComparison.label}` : ''}
          </span>
          <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
            <span className="font-mono-tech tabular-nums" style={{ fontSize: '24px', fontWeight: 700 }}>
              {report ? formatMinutes(report.weekComparison.currentTotalMinutes) : '—'}
            </span>
            {report && (
              <span className={deltaBadgeClass(report.weekComparison)}>
                {deltaBadgeText(report.weekComparison)} vs last wk
              </span>
            )}
          </div>
          <span className="font-mono-tech tabular-nums text-muted" style={{ fontSize: '11.5px' }}>
            {report
              ? `${report.weekComparison.daysStudied}/7 active · avg ${formatMinutes(report.weekComparison.avgMinutes)}/day`
              : 'Loading weekly total...'}
          </span>
        </div>

        <div className="rpt-masthead-stat">
          <span className="font-mono-tech" style={{ fontSize: '10.5px', fontWeight: 700, letterSpacing: '0.08em', opacity: 0.82 }}>
            THIS MONTH {report ? `· ${report.monthComparison.label}` : ''}
          </span>
          <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
            <span className="font-mono-tech tabular-nums" style={{ fontSize: '24px', fontWeight: 700 }}>
              {report ? formatMinutes(report.monthComparison.currentTotalMinutes) : '—'}
            </span>
            {report && (
              <span className={deltaBadgeClass(report.monthComparison)}>
                {deltaBadgeText(report.monthComparison)} vs last mo
              </span>
            )}
          </div>
          <span className="font-mono-tech tabular-nums text-muted" style={{ fontSize: '11.5px' }}>
            {report
              ? `${report.monthComparison.daysStudied}/${report.monthComparison.elapsedDays} active · best ${report.monthComparison.bestLabel ?? '—'}`
              : 'Loading monthly total...'}
          </span>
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

      {/* Centerpiece Bento Row: 24h Polar Study Clock + Week/Month Comparison */}
      <div className="bento-grid">
        <div className="col-span-5" style={{ display: 'flex', flexDirection: 'column' }}>
          <SurfaceCard
            className="flex-1"
            code="LISTENING CLOCK · 24 HOURS"
            title="Study Clock"
            status={report && report.clockTotalMinutes > 0 ? 'cobalt' : 'off'}
            headerRight={
              <div className="flex-row gap-2" style={{ alignItems: 'center' }}>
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
                  text="WEEK = selected Mon–Sun week · 30D = last 30 days ending on selected date · ALL = every recorded session in local history."
                />
              </div>
            }
          >
            <div className="flex-col gap-3">
              {loading && !report ? (
                <div className="rpt-skel" style={{ height: '296px' }} aria-label="Loading study clock" />
              ) : (
                <div className="rpt-clock-well">{renderPolarClock()}</div>
              )}

              <div className="flex-between flex-wrap gap-2">
                <div className="rpt-legend">
                  <span className="rpt-legend-item">
                    <span className="rpt-swatch" style={{ background: 'var(--rpt-tt-low)' }} />
                    Low
                  </span>
                  <span className="rpt-legend-item">
                    <span className="rpt-swatch" style={{ background: 'var(--rpt-tt)' }} />
                    High
                  </span>
                  <span className="rpt-legend-item">
                    <span className="rpt-swatch" style={{ background: 'var(--rpt-best-fill)', border: '1px solid var(--rpt-best-ink)' }} />
                    Peak
                  </span>
                </div>
                <span className="font-mono-tech text-muted tabular-nums" style={{ fontSize: '11px' }}>
                  {report ? `Total: ${formatMinutes(report.clockTotalMinutes)}` : ''}
                </span>
              </div>
            </div>
          </SurfaceCard>
        </div>

        <div className="col-span-7" style={{ display: 'flex', flexDirection: 'column' }}>
          <SurfaceCard
            className="flex-1"
            code={
              activeComparison
                ? `${activeComparison.label} VS ${activeComparison.prevLabel}`
                : 'PERIOD COMPARISON'
            }
            title={compMode === 'week' ? 'vs. Last Week' : 'vs. Last Month'}
            status={activeComparison && activeComparison.deltaMinutes >= 0 ? 'olive' : 'amber'}
            headerRight={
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
            }
          >
            <div className="flex-col gap-3">
              {loading && !activeComparison ? (
                <>
                  <div className="rpt-skel" style={{ height: '62px' }} />
                  <div className="rpt-skel" style={{ height: '218px' }} />
                </>
              ) : activeComparison ? (
                <>
                  <div className="rpt-kpi-strip">
                    <div className="rpt-kpi-cell">
                      <span className="rpt-kpi-label">Total</span>
                      <span className="rpt-kpi-val">{formatMinutes(activeComparison.currentTotalMinutes)}</span>
                      <span className="rpt-kpi-sub">prev {formatMinutes(activeComparison.previousTotalMinutes)}</span>
                    </div>
                    <div className="rpt-kpi-cell">
                      <span className="rpt-kpi-label">Best</span>
                      <span className="rpt-kpi-val">
                        {activeComparison.bestLabel && activeComparison.bestMinutes > 0
                          ? `${activeComparison.bestLabel} · ${formatMinutes(activeComparison.bestMinutes)}`
                          : '—'}
                      </span>
                      <span className="rpt-kpi-sub">prev {formatMinutes(activeComparison.prevBestMinutes)}</span>
                    </div>
                    <div className="rpt-kpi-cell">
                      <span className="rpt-kpi-label">Average</span>
                      <span className="rpt-kpi-val">
                        {formatMinutes(activeComparison.avgMinutes)}
                        {compMode === 'week' ? '/d' : '/wk'}
                      </span>
                      <span className="rpt-kpi-sub">
                        prev {formatMinutes(activeComparison.prevAvgMinutes)}
                        {compMode === 'week' ? '/d' : '/wk'}
                      </span>
                    </div>
                    <div className="rpt-kpi-cell">
                      <span className="rpt-kpi-label">Active Days</span>
                      <span className="rpt-kpi-val">
                        {activeComparison.daysStudied}/{activeComparison.periodDays}
                      </span>
                      <span className="rpt-kpi-sub">
                        {compMode === 'week' ? 'Click bar for day' : 'Elapsed incl. 0m'}
                      </span>
                    </div>
                  </div>

                  <PanelFrame padding="sm">{renderComparisonChart(activeComparison)}</PanelFrame>

                  <div className="rpt-inspector">
                    <span>
                      {hoveredBucket ? (
                        <>
                          <strong>{hoveredBucket.label}</strong> ({hoveredBucket.detailLabel}) · Current{' '}
                          <strong>{formatMinutes(hoveredBucket.currentMinutes)}</strong> vs Previous{' '}
                          {formatMinutes(hoveredBucket.previousMinutes)} ·{' '}
                          <strong>{formatSignedMinutes(hoveredBucket.deltaMinutes)}</strong>
                        </>
                      ) : activeComparison.currentTotalMinutes === 0 && activeComparison.previousTotalMinutes === 0 ? (
                        'No stopwatch intervals cached in this window yet — press Refresh 60d or run a Timetable block stopwatch.'
                      ) : (
                        <>
                          {compMode === 'week' ? 'Click any day bar to inspect its 12a–12a tape. ' : 'W5 reflects remaining calendar days of the month. '}
                          Delta: <strong>{formatSignedMinutes(activeComparison.deltaMinutes)}</strong>
                          {activeComparison.deltaPct !== null
                            ? ` (${activeComparison.deltaPct > 0 ? '+' : ''}${activeComparison.deltaPct}%)`
                            : ''}
                        </>
                      )}
                    </span>
                    <div className="rpt-legend">
                      <span className="rpt-legend-item">
                        <span className="rpt-swatch" style={{ background: 'var(--rpt-tt)' }} />
                        Current
                      </span>
                      <span className="rpt-legend-item">
                        <span
                          className="rpt-swatch"
                          style={{ background: 'var(--rpt-prior-fill)', border: '1px solid var(--rpt-prior-stroke)' }}
                        />
                        Previous
                      </span>
                    </div>
                  </div>
                </>
              ) : null}
            </div>
          </SurfaceCard>
        </div>
      </div>

      {/* Full 12:00 AM -> 12:00 AM Timing Tape */}
      <SurfaceCard
        code={`FULL DAY · 12:00 AM → 12:00 AM (1,440 MIN) · ${timezoneOffset}`}
        title={`Day Timing Tape — ${formatDateShort(date)}`}
        status={report && report.dayStudiedMinutes > 0 ? 'olive' : 'cobalt'}
        headerRight={
          report && (
            <span className="badge badge-neutral tabular-nums">
              6a–12a daytime gap:{' '}
              {report.daytimeLongestGap
                ? `${formatMinutes(report.daytimeLongestGap.durationMinutes)} (${formatMinutes(report.daytimeUnstudiedElapsedMinutes)} total)`
                : formatMinutes(report.daytimeUnstudiedElapsedMinutes)}
            </span>
          )
        }
      >
        <div className="flex-col gap-3">
          {loading && !report ? (
            <div className="rpt-skel" style={{ height: '126px' }} aria-label="Loading full day timing tape" />
          ) : report ? (
            <>
              <PanelFrame padding="sm">{renderTimingTape(report)}</PanelFrame>

              <div className="rpt-inspector">
                <span>
                  {tapeHover ? (
                    <>
                      <strong>{tapeHover.label}</strong> · {tapeHover.detail}
                    </>
                  ) : (
                    defaultTapeSummary
                  )}
                </span>
              </div>

              <div className="rpt-legend">
                <span className="rpt-legend-item">
                  <span className="rpt-swatch" style={{ background: 'var(--rpt-tt)' }} />
                  TickTick Stopwatch
                </span>
                <span className="rpt-legend-item">
                  <span className="rpt-swatch" style={{ background: 'var(--rpt-sw)' }} />
                  GateTrack Stopwatch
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
                  Unstudied (Elapsed)
                </span>
                <span className="rpt-legend-item">
                  <span className="rpt-swatch" style={{ border: '1px solid var(--surface-line)' }} />
                  Remaining Day
                </span>
                <span className="rpt-legend-item">
                  <span
                    className="rpt-swatch-diamond"
                    style={{ background: 'var(--rpt-best-fill)', border: '1px solid var(--rpt-best-ink)' }}
                  />
                  Completed (no timer)
                </span>
              </div>
            </>
          ) : null}
        </div>
      </SurfaceCard>

      {/* Unified Chronological Day Session Log */}
      <SurfaceCard
        code="TICKTICK + GATE TRACK STOPWATCH"
        title={`Session Log — ${formatDateShort(date)} (${report?.dayLog.length ?? 0})`}
        status={report && report.dayLog.length > 0 ? 'cobalt' : 'off'}
      >
        {!report || report.dayLog.length === 0 ? (
          <div className="feedback-callout flex-col gap-2" style={{ alignItems: 'center', textAlign: 'center', padding: '24px 20px' }}>
            <StatusDot color="off" />
            <h3 className="ui-empty-title" style={{ color: 'inherit' }}>
              No stopwatch sessions logged on {formatDateShort(date)}
            </h3>
            <p className="ui-empty-desc" style={{ color: 'inherit', opacity: 0.9 }}>
              Start any block&apos;s stopwatch in Timetable → Focus Drawer (runs ≥ 60s save automatically) or sync TickTick history.
            </p>
            {!ticktickConfigured && (
              <ActionButton size="sm" variant="primary" onClick={onOpenSettings}>
                Configure TickTick in Settings
              </ActionButton>
            )}
          </div>
        ) : (
          <PanelFrame padding="sm">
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
                      <td className="font-mono-tech text-muted">
                        {item.subjectCode ?? '—'}
                      </td>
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
          </PanelFrame>
        )}
      </SurfaceCard>
    </div>
  );
};
