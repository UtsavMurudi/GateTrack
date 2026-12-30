import React, { useEffect, useId, useState } from 'react';
import type {
  StudyClockGap,
  StudyClockInterval,
  StudyClockMarker,
  StudyClockResponse,
} from '@shared/types';
import { formatDateShort, formatMinutes } from '@/utils/format';
import { ActionButton } from './ui';

interface TapeSelection {
  label: string;
  detail: string;
}

function formatMinuteOfDay(minute: number): string {
  const clamped = Math.max(0, Math.min(1440, Math.round(minute)));
  if (clamped === 1440) return '12:00 AM';
  const h24 = Math.floor(clamped / 60);
  const m = clamped % 60;
  const suffix = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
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
    <section
      className={compact ? 'rpt-divider-section rpt-divider-section-compact' : 'rpt-divider-section'}
      data-tour={dataTour}
      aria-label="Full day timing tape"
    >
      <div className="rpt-section-head">
        <h2 className="rpt-section-title">
          Full Day · {formatDateShort(date)} (12:00 AM – 12:00 AM)
        </h2>
        <span className="mobile-swipe-hint">Swipe timeline →</span>
        {report && (
          <span
            className="font-mono-tech text-secondary tabular-nums"
            style={{ fontSize: '11px' }}
          >
            6 AM–12 AM gap:{' '}
            <strong className="text-bright">
              {report.daytimeLongestGap
                ? formatMinutes(report.daytimeLongestGap.durationMinutes)
                : formatMinutes(report.daytimeUnstudiedElapsedMinutes)}
            </strong>
            {report.daytimeLongestGap &&
              report.daytimeLongestGap.durationMinutes !== report.daytimeUnstudiedElapsedMinutes && (
                <> ({formatMinutes(report.daytimeUnstudiedElapsedMinutes)} total)</>
              )}
          </span>
        )}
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
