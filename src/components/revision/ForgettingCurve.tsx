import React from 'react';
import { addDays } from '@shared/services/dateUtils';
import { computeRetrievability, daysForRetrievability } from '@shared/services/fsrs';
import { formatDateShort } from '@/utils/format';

export interface ForgettingCurveProps {
  chapterTitle: string;
  lastRevisedDate: string;
  stability: number;
  elapsedDays: number;
  goalPct: number;
  rTodayPct: number;
  daysToGoalTotal: number;
}

export const ForgettingCurve: React.FC<ForgettingCurveProps> = ({
  chapterTitle,
  lastRevisedDate,
  stability,
  elapsedDays,
  goalPct,
  rTodayPct,
  daysToGoalTotal,
}) => {
  const width = 640;
  const height = 132;
  const padL = 40;
  const padR = 16;
  const padT = 16;
  const padB = 24;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const minY = rTodayPct < 65 ? Math.max(0, Math.floor(rTodayPct / 10) * 10) : 65;
  const maxY = 100;
  const ySpan = Math.max(10, maxY - minY);

  const horizonDays = Math.max(
    14,
    Math.ceil(
      Math.max(
        elapsedDays * 1.35,
        daysForRetrievability(stability, 0.72),
        daysToGoalTotal * 1.5,
      ),
    ),
  );

  const xOf = (d: number) => padL + (Math.min(horizonDays, Math.max(0, d)) / horizonDays) * plotW;
  const yOf = (pct: number) => padT + ((maxY - Math.min(maxY, Math.max(minY, pct))) / ySpan) * plotH;

  const samples = 40;
  const curveCoords = Array.from({ length: samples + 1 }, (_, i) => {
    const d = (horizonDays * i) / samples;
    const pct = computeRetrievability(d, stability) * 100;
    return { d, pct, x: xOf(d), y: yOf(pct) };
  });

  const linePath = curveCoords
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(' ');
  const baseLineY = padT + plotH;
  const areaPath = `${linePath} L ${curveCoords[curveCoords.length - 1].x.toFixed(1)} ${baseLineY.toFixed(1)} L ${curveCoords[0].x.toFixed(1)} ${baseLineY.toFixed(1)} Z`;

  const yTicks: number[] = [];
  for (let v = Math.ceil(minY / 10) * 10; v <= 100; v += 10) {
    if (Math.abs(v - goalPct) >= 3) yTicks.push(v);
  }
  const goalY = yOf(goalPct);

  const showToday = elapsedDays <= horizonDays;
  const todayX = xOf(elapsedDays);
  const todayY = yOf(computeRetrievability(elapsedDays, stability) * 100);
  const todayLabelRight = todayX > width - 110;

  const showGoalCross = elapsedDays < daysToGoalTotal && daysToGoalTotal <= horizonDays;
  const goalCrossX = xOf(daysToGoalTotal);
  const goalCrossDay = Math.ceil(daysToGoalTotal);
  const goalCrossDate = addDays(lastRevisedDate, goalCrossDay);

  const midDay = Math.round(horizonDays / 2);

  return (
    <div className="flex-col" style={{ gap: '4px' }}>
      <div className="flex-between flex-wrap gap-2 text-dim tabular-nums" style={{ fontSize: '10px' }}>
        <div className="flex-row gap-3 flex-wrap" style={{ alignItems: 'center' }}>
          <span className="flex-row gap-1" style={{ alignItems: 'center' }}>
            <span style={{ display: 'inline-block', width: '12px', height: '2px', background: 'var(--sky-pop)' }} />
            Recall curve
          </span>
          <span className="flex-row gap-1" style={{ alignItems: 'center' }}>
            <span style={{ display: 'inline-block', width: '12px', borderTop: '1.5px dashed var(--status-warning)' }} />
            {goalPct}% goal
          </span>
          <span className="flex-row gap-1" style={{ alignItems: 'center' }}>
            <span style={{ display: 'inline-block', width: '7px', height: '7px', borderRadius: '9999px', background: 'var(--control-selected-line)' }} />
            Today ({rTodayPct}%)
          </span>
        </div>
        <span>Next {horizonDays} days from review</span>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        width="100%"
        height={height}
        role="img"
        aria-label={`Forgetting curve for ${chapterTitle} showing estimated recall from day 0 to day ${horizonDays} against ${goalPct}% goal`}
        style={{
          display: 'block',
          background: 'var(--bg-container)',
          border: '1px solid var(--border-subtle)',
          borderRadius: 'var(--radius-panel)',
        }}
      >
        {yTicks.map((tick) => {
          const y = yOf(tick);
          return (
            <g key={tick}>
              <line
                x1={padL}
                y1={y}
                x2={width - padR}
                y2={y}
                stroke="var(--border-subtle)"
                strokeWidth={1}
              />
              <text
                x={padL - 6}
                y={y + 3}
                textAnchor="end"
                fill="var(--text-secondary)"
                style={{ fontSize: '9.5px', fontFamily: 'var(--font-mono)' }}
              >
                {tick}%
              </text>
            </g>
          );
        })}

        {/* Goal reference line */}
        <line
          x1={padL}
          y1={goalY}
          x2={width - padR}
          y2={goalY}
          stroke="var(--status-warning)"
          strokeWidth={1.25}
          strokeDasharray="5 4"
        />
        <text
          x={padL - 6}
          y={goalY + 3}
          textAnchor="end"
          fill="var(--status-warning)"
          style={{ fontSize: '9.5px', fontWeight: 700, fontFamily: 'var(--font-mono)' }}
        >
          {goalPct}%
        </text>
        <text
          x={width - padR - 2}
          y={goalY - 4}
          textAnchor="end"
          fill="var(--status-warning)"
          style={{ fontSize: '9px', fontFamily: 'var(--font-mono)' }}
        >
          {goalPct}% goal
        </text>

        {/* Area + recall curve */}
        <path d={areaPath} fill="var(--sky-pop)" fillOpacity={0.11} />
        <path
          d={linePath}
          fill="none"
          stroke="var(--sky-pop)"
          strokeWidth={2}
          strokeLinejoin="round"
          strokeLinecap="round"
        />

        {/* Goal crossing marker */}
        {showGoalCross && (
          <circle
            cx={goalCrossX}
            cy={goalY}
            r={4}
            fill="var(--bg-container)"
            stroke="var(--status-warning)"
            strokeWidth={2}
          >
            <title>{`Crosses ${goalPct}% goal on ${formatDateShort(goalCrossDate)} (day ${goalCrossDay})`}</title>
          </circle>
        )}

        {/* Today vertical hairline + marker */}
        {showToday && (
          <g>
            <line
              x1={todayX}
              y1={padT}
              x2={todayX}
              y2={baseLineY}
              stroke="var(--control-selected-line)"
              strokeOpacity={0.45}
              strokeDasharray="2 3"
              strokeWidth={1}
            />
            <circle
              cx={todayX}
              cy={todayY}
              r={4.5}
              fill="var(--control-selected-line)"
              stroke="var(--bg-container)"
              strokeWidth={1.5}
            >
              <title>{`Today (day ${elapsedDays}): ~${rTodayPct}% estimated recall`}</title>
            </circle>
            <text
              x={todayLabelRight ? todayX - 8 : todayX + 8}
              y={Math.max(padT + 10, todayY - 6)}
              textAnchor={todayLabelRight ? 'end' : 'start'}
              fill="var(--text-primary)"
              style={{ fontSize: '9.5px', fontWeight: 600, fontFamily: 'var(--font-mono)' }}
            >
              Today · {rTodayPct}%
            </text>
          </g>
        )}

        {/* X-axis ticks */}
        <line x1={padL} y1={baseLineY} x2={width - padR} y2={baseLineY} stroke="var(--border-subtle)" strokeWidth={1} />
        <text x={padL} y={height - 7} textAnchor="start" fill="var(--text-secondary)" style={{ fontSize: '9.5px', fontFamily: 'var(--font-mono)' }}>
          Reviewed (0d)
        </text>
        <text x={padL + plotW / 2} y={height - 7} textAnchor="middle" fill="var(--text-secondary)" style={{ fontSize: '9.5px', fontFamily: 'var(--font-mono)' }}>
          {midDay}d
        </text>
        <text x={width - padR} y={height - 7} textAnchor="end" fill="var(--text-secondary)" style={{ fontSize: '9.5px', fontFamily: 'var(--font-mono)' }}>
          {horizonDays}d
        </text>
      </svg>

      <div className="text-dim" style={{ fontSize: '10.5px', lineHeight: 1.4 }}>
        Shows how estimated recall fades each day after your last review if you don&apos;t revise again. Reviewing before the curve crosses the {goalPct}% goal line resets it upward and slows future fading.
      </div>
    </div>
  );
};
