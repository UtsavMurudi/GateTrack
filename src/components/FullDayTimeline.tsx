import React, { useEffect, useId, useState } from 'react';
import type {
  StudyClockGap,
  StudyClockInterval,
  StudyClockMarker,
  StudyClockResponse,
  StudyDayWindow,
} from '@shared/types';
import { formatDateShort, formatMinuteOfDay, formatMinutes } from '@/utils/format';
import { ActionButton } from './ui';

interface TapeSelection {
  label: string;
  detail: string;
}

function getEffectiveWindow(report: StudyClockResponse): StudyDayWindow {
  if (report.studyWindow) return report.studyWindow;
  return {
    startMinute: 0,
    configuredEndMinute: 1440,
    displayEndMinute: 1440,
    configuredDurationMinutes: 1440,
    displayDurationMinutes: 1440,
    wrapsMidnight: false,
    isExtended: false,
    isFullDay: true,
    anchorDate: report.date,
    endDate: report.date,
    nowMinute: report.nowMinute,
    isBeforeStart: false,
    studiedMinutes: report.dayStudiedMinutes,
    unstudiedElapsedMinutes: report.dayUnstudiedElapsedMinutes,
    remainingMinutes: report.dayRemainingMinutes,
    longestGap: report.longestUnstudiedGap,
    intervals: report.intervals,
    gaps: report.gaps,
    markers: report.markers,
  };
}

function buildWindowTicks(winStart: number, winEnd: number): number[] {
  const duration = Math.max(1, winEnd - winStart);
  const step = duration <= 480 ? 60 : duration <= 960 ? 120 : 180;
  const minEdgeGap = step * 0.35;
  const ticks: number[] = [winStart];
  const firstInterior = Math.ceil((winStart + 1) / step) * step;
  for (let m = firstInterior; m < winEnd; m += step) {
    if (m - winStart < minEdgeGap || winEnd - m < minEdgeGap) continue;
    ticks.push(m);
  }
  ticks.push(winEnd);
  return ticks;
}

export interface FullDayTimelineProps {
  date: string;
  report: StudyClockResponse | null;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  compact?: boolean;
  dataTour?: string;
}

export const FullDayTimeline: React.FC<FullDayTimelineProps> = ({
  date,
  report,
  loading = false,
  error = null,
  onRetry,
  compact = false,
  dataTour,
}) => {
  const [tapeHover, setTapeHover] = useState<TapeSelection | null>(null);
  const hatchId = useId();

  useEffect(() => {
    setTapeHover(null);
  }, [date, report]);

  const win = report ? getEffectiveWindow(report) : null;
  const effectiveDate = win?.anchorDate ?? date;

  const fmtRangeTime = (m: number) => formatMinuteOfDay(m, { showNextDay: Boolean(win?.wrapsMidnight) });

  const renderTimingTape = (windowData: StudyDayWindow) => {
    const svgW = 960;
    const svgH = 116;
    const markerY = 104;
    const padX = 12;
    const trackW = svgW - padX * 2;
    const winStart = windowData.startMinute;
    const winEnd = windowData.displayEndMinute;
    const winSpan = Math.max(1, winEnd - winStart);
    const xForMin = (m: number) =>
      padX + ((Math.max(winStart, Math.min(winEnd, m)) - winStart) / winSpan) * trackW;
    const ticks = buildWindowTicks(winStart, winEnd);
    const showMidnightLine = winStart < 1440 && winEnd > 1440;
    const showConfiguredEndLine =
      windowData.isExtended &&
      windowData.configuredEndMinute > winStart &&
      windowData.configuredEndMinute < winEnd;

    const selectGap = (g: StudyClockGap): TapeSelection => ({
      label: `${fmtRangeTime(g.startMinute)} – ${fmtRangeTime(g.endMinute)}`,
      detail: `${formatMinutes(g.durationMinutes)} · ${g.isFuture ? 'Remaining today' : 'Unstudied time'}`,
    });
    const selectInterval = (iv: StudyClockInterval): TapeSelection => ({
      label: `${fmtRangeTime(iv.startMinute)} – ${fmtRangeTime(iv.endMinute)}`,
      detail: `${formatMinutes(iv.durationMinutes)} · ${iv.subjectCode ? `${iv.subjectCode} · ` : ''}${iv.title}`,
    });
    const selectMarker = (mk: StudyClockMarker): TapeSelection => ({
      label: fmtRangeTime(mk.minute),
      detail: `Completed (${mk.kind})${mk.subjectCode ? ` · ${mk.subjectCode}` : ''} · ${mk.title} (no timer)`,
    });

    const ariaRange = `${formatMinuteOfDay(winStart)} to ${formatMinuteOfDay(winEnd, { showNextDay: windowData.wrapsMidnight })}`;

    return (
      <div className="rpt-tape-scroll">
        <div className="rpt-tape-inner">
          <svg
            viewBox={`0 0 ${svgW} ${svgH}`}
            width="100%"
            style={{ display: 'block' }}
            role="img"
            aria-label={`Study day ${ariaRange} timing diagram for ${windowData.anchorDate}`}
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

            {ticks.map((m, idx) => {
              const x = xForMin(m);
              const isFirst = idx === 0;
              const isLast = idx === ticks.length - 1;
              return (
                <g key={`ruler-${m}`}>
                  <line x1={x} y1={18} x2={x} y2={24} stroke="var(--surface-line)" strokeWidth={1} />
                  <text
                    x={x}
                    y={12}
                    textAnchor={isFirst ? 'start' : isLast ? 'end' : 'middle'}
                    fontFamily="var(--font-mono)"
                    fontSize={10}
                    fontWeight={500}
                    fill="var(--text-tertiary)"
                  >
                    {formatMinuteOfDay(m, { compact: true })}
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

            {windowData.gaps.map((g, i) => {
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
                  aria-label={`${fmtRangeTime(g.startMinute)} to ${fmtRangeTime(g.endMinute)}: ${g.isFuture ? 'remaining' : 'unstudied'} ${formatMinutes(g.durationMinutes)}`}
                  onMouseEnter={() => setTapeHover(selectGap(g))}
                  onMouseLeave={() => setTapeHover(null)}
                  onFocus={() => setTapeHover(selectGap(g))}
                  onBlur={() => setTapeHover(null)}
                />
              );
            })}

            {windowData.intervals.map((iv) => {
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
                  aria-label={`${iv.title}: ${fmtRangeTime(iv.startMinute)} to ${fmtRangeTime(iv.endMinute)}`}
                  onMouseEnter={() => setTapeHover(selectInterval(iv))}
                  onMouseLeave={() => setTapeHover(null)}
                  onFocus={() => setTapeHover(selectInterval(iv))}
                  onBlur={() => setTapeHover(null)}
                />
              );
            })}

            {showMidnightLine && (
              <line
                x1={xForMin(1440)}
                y1={24}
                x2={xForMin(1440)}
                y2={76}
                stroke="var(--text-tertiary)"
                strokeOpacity={0.55}
                strokeDasharray="2 3"
                strokeWidth={1}
                pointerEvents="none"
              />
            )}

            {showConfiguredEndLine && (
              <line
                x1={xForMin(windowData.configuredEndMinute)}
                y1={24}
                x2={xForMin(windowData.configuredEndMinute)}
                y2={76}
                stroke="var(--rpt-pin)"
                strokeOpacity={0.75}
                strokeDasharray="3 3"
                strokeWidth={1.25}
                pointerEvents="none"
              />
            )}

            {windowData.nowMinute !== null && (
              <g pointerEvents="none">
                <line
                  x1={xForMin(windowData.nowMinute)}
                  y1={18}
                  x2={xForMin(windowData.nowMinute)}
                  y2={80}
                  stroke="var(--rpt-pin)"
                  strokeWidth={2}
                />
                <rect
                  x={Math.min(svgW - 42, Math.max(padX, xForMin(windowData.nowMinute) - 15))}
                  y={79}
                  width={30}
                  height={12}
                  fill="var(--rpt-pin)"
                />
                <text
                  x={Math.min(svgW - 27, Math.max(padX + 15, xForMin(windowData.nowMinute)))}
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
              y1={markerY}
              x2={padX + trackW}
              y2={markerY}
              stroke="var(--border-subtle)"
              strokeDasharray="2 4"
              strokeWidth={1}
            />
            {windowData.markers.map((mk) => {
              const cx = xForMin(mk.minute);
              return (
                <rect
                  key={mk.id}
                  x={cx - 4.5}
                  y={markerY - 4.5}
                  width={9}
                  height={9}
                  transform={`rotate(45 ${cx} ${markerY})`}
                  fill="var(--rpt-pin)"
                  stroke="var(--rpt-pin-ink)"
                  strokeWidth={0.85}
                  style={{ cursor: 'pointer' }}
                  tabIndex={0}
                  role="button"
                  aria-label={`Completed ${mk.title} at ${fmtRangeTime(mk.minute)}`}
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

  const headingLabel = (() => {
    if (!win) return `Study Day · ${formatDateShort(date)}`;
    if (win.isFullDay) {
      return `Full Day · ${formatDateShort(effectiveDate)} (12:00 AM – 12:00 AM)`;
    }
    const base = `Study Day · ${formatDateShort(effectiveDate)} (${formatMinuteOfDay(win.startMinute)} – ${formatMinuteOfDay(win.configuredEndMinute)})`;
    return win.isExtended ? `${base} · Extended to ${formatMinuteOfDay(win.displayEndMinute)}` : base;
  })();

  const defaultTapeSummary = win
    ? [
        `Studied ${formatMinutes(win.studiedMinutes)} (${Math.round((win.studiedMinutes / Math.max(1, win.configuredDurationMinutes)) * 100)}%)`,
        `Unstudied ${formatMinutes(win.unstudiedElapsedMinutes)}`,
        win.isBeforeStart && win.nowMinute === null
          ? `Starts at ${formatMinuteOfDay(win.startMinute)} · Remaining ${formatMinutes(win.remainingMinutes)}`
          : win.remainingMinutes > 0
            ? `Remaining ${formatMinutes(win.remainingMinutes)}`
            : null,
        win.longestGap
          ? `Longest gap ${fmtRangeTime(win.longestGap.startMinute)}–${fmtRangeTime(win.longestGap.endMinute)} (${formatMinutes(win.longestGap.durationMinutes)})`
          : null,
      ]
        .filter(Boolean)
        .join(' · ')
    : '';

  return (
    <section
      className={compact ? 'rpt-divider-section rpt-divider-section-compact' : 'rpt-divider-section'}
      data-tour={dataTour}
      aria-label={win?.isFullDay ? 'Full day timing tape' : 'Study day timing tape'}
    >
      <div className="rpt-section-head">
        <h2 className="rpt-section-title">{headingLabel}</h2>
        <span className="mobile-swipe-hint">Swipe timeline →</span>
      </div>

      {error && !report ? (
        <div className="feedback-callout flex-between flex-wrap gap-2" style={{ padding: '10px 14px' }}>
          <span className="font-mono-tech" style={{ fontSize: '12px' }}>
            {error}
          </span>
          {onRetry && (
            <ActionButton size="sm" onClick={onRetry}>
              Retry
            </ActionButton>
          )}
        </div>
      ) : loading && !report ? (
        <div
          className="rpt-skel"
          role="status"
          aria-busy="true"
          aria-label="Loading day timeline"
          style={{ height: '112px' }}
        />
      ) : report && win ? (
        <>
          {renderTimingTape(win)}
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
                Stopwatch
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
  );
};
