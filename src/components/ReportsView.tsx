import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  ComparisonBucket,
  DaySessionLogItem,
  PeriodComparison,
  RidgelineWeekRow,
  StudyClockRange,
  StudyClockResponse,
} from '@shared/types';
import { api } from '@/utils/api';
import { formatDateShort, formatMinutes, formatTimeInOffset } from '@/utils/format';
import { ActionButton, FieldInput, InfoTip, StatusDot } from './ui';
import { FullDayTimeline } from './FullDayTimeline';
import { RefreshCw, Sparkles, Trash2 } from 'lucide-react';
import { StatsPosterCard } from './highlights/StatsPosterCard';
import { WrappedDeckModal } from './highlights/WrappedDeckModal';
import { StudyClockWheel, formatHourRange } from './reports/StudyClockWheel';
import { StudyRidgelineChart, formatHourStart } from './reports/StudyRidgelineChart';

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
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [wrappedOpen, setWrappedOpen] = useState(false);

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
            <button
              type="button"
              className="wrap-btn-pop poster-print-hide"
              onClick={() => setWrappedOpen(true)}
            >
              <Sparkles size={12} aria-hidden="true" />
              GATE Wrapped
            </button>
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
                <div className="rpt-clock-wrap">
                  <StudyClockWheel
                    hourlyMinutes={report?.hourlyMinutes ?? Array.from({ length: 24 }, () => 0)}
                    clockMax={clockMax}
                    hoveredHour={hoveredHour}
                    onHoverHour={setHoveredHour}
                  />
                </div>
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
            <StudyRidgelineChart
              weeks={report.ridgelineWeeks ?? []}
              hoveredRidge={hoveredRidge}
              onHoverRidge={setHoveredRidge}
            />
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
      <FullDayTimeline date={date} report={report} loading={loading} />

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

      {/* Letterboxd-inspired Stats Poster (No Diary) */}
      <StatsPosterCard refreshStamp={`${date}:${report?.clockTotalMinutes ?? 0}`} />

      <WrappedDeckModal
        open={wrappedOpen}
        onClose={() => setWrappedOpen(false)}
        onNotify={onNotify}
      />
    </div>
  );
};
