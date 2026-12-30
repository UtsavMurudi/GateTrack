import React from 'react';
import type { ComparisonBucket, PeriodComparison } from '@shared/types';
import { formatMinutes } from '@/utils/format';

export const WEEKDAY_FULL: Record<string, string> = {
  Mon: 'MONDAY',
  Tue: 'TUESDAY',
  Wed: 'WEDNESDAY',
  Thu: 'THURSDAY',
  Fri: 'FRIDAY',
  Sat: 'SATURDAY',
  Sun: 'SUNDAY',
};

export function formatSignedMinutes(mins: number): string {
  if (mins === 0) return '0m';
  return mins > 0 ? `+${formatMinutes(mins)}` : `−${formatMinutes(Math.abs(mins))}`;
}

export type ComparisonMode = 'week' | 'month';

export interface PeriodComparisonCardProps {
  compMode: ComparisonMode;
  activeComparison: PeriodComparison | null;
  loading: boolean;
  date: string;
  hoveredBucket: ComparisonBucket | null;
  onCompModeChange: (mode: ComparisonMode) => void;
  onHoverBucket: (bucket: ComparisonBucket | null) => void;
  onSelectDate: (date: string) => void;
}

export const PeriodComparisonCard: React.FC<PeriodComparisonCardProps> = ({
  compMode,
  activeComparison,
  loading,
  date,
  hoveredBucket,
  onCompModeChange,
  onHoverBucket,
  onSelectDate,
}) => {
  const busiestPeriodText = activeComparison?.bestLabel
    ? compMode === 'week'
      ? (WEEKDAY_FULL[activeComparison.bestLabel] ?? activeComparison.bestLabel.toUpperCase())
      : activeComparison.bestLabel
    : '—';

  const renderComparisonChart = (comp: PeriodComparison) => {
    const svgW = 820;
    const svgH = 264;
    const padL = 44;
    const padR = 128;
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
    const bottomLabelY = padT + plotH - 4;
    const avgLabelY =
      yAvg !== null
        ? closeLines
          ? Math.min(bottomLabelY, yAvg + 13)
          : Math.min(bottomLabelY, yAvg)
        : null;
    const bestLabelY =
      yBest !== null
        ? closeLines && avgLabelY !== null && Math.abs(avgLabelY - yBest) < 13
          ? Math.max(padT + 8, avgLabelY - 13)
          : Math.min(bottomLabelY, yBest)
        : null;

    return (
      <svg
        viewBox={`0 0 ${svgW} ${svgH}`}
        width="100%"
        style={{ display: 'block', maxHeight: '280px' }}
        role="img"
        aria-label={`${compMode === 'week' ? 'Weekly' : 'Monthly'} study time comparison bar chart`}
      >
        {[0, 0.5, 1].map((frac) => {
          const y = padT + plotH * (1 - frac);
          const tickMins = Math.round(maxVal * frac);
          const tickLabel =
            tickMins === 0 ? '0h' : tickMins < 60 ? `${tickMins}m` : `${+(tickMins / 60).toFixed(1)}h`;
          return (
            <g key={frac}>
              <line
                x1={padL}
                y1={y}
                x2={padL + plotW}
                y2={y}
                stroke="var(--surface-line)"
                strokeOpacity={frac === 0 ? 0.5 : 0.22}
                strokeWidth={1}
              />
              <text
                x={padL - 8}
                y={y + 3.5}
                textAnchor="end"
                fontFamily="var(--font-mono)"
                fontSize={10}
                fill="var(--text-tertiary)"
              >
                {tickLabel}
              </text>
            </g>
          );
        })}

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
              onMouseEnter={() => onHoverBucket(b)}
              onMouseLeave={() => onHoverBucket(null)}
              onFocus={() => onHoverBucket(b)}
              onBlur={() => onHoverBucket(null)}
              onClick={() => {
                if (compMode === 'week' && b.date) onSelectDate(b.date);
              }}
              onKeyDown={(e) => {
                if (compMode === 'week' && b.date && (e.key === 'Enter' || e.key === ' ')) {
                  e.preventDefault();
                  onSelectDate(b.date);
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

        {yBest !== null && bestLabelY !== null && (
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
              y={bestLabelY + 3.5}
              fontFamily="var(--font-mono)"
              fontSize={9.5}
              fontWeight={700}
              fill="var(--rpt-best-line)"
            >
              {compMode === 'week' ? 'WK BEST' : 'MO BEST'} {formatMinutes(comp.bestMinutes)}
            </text>
          </g>
        )}
      </svg>
    );
  };

  return (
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
              onHoverBucket(null);
              onCompModeChange('week');
            }}
          >
            Week
          </button>
          <button
            type="button"
            className="rpt-seg-btn"
            aria-pressed={compMode === 'month'}
            onClick={() => {
              onHoverBucket(null);
              onCompModeChange('month');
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
  );
};
