import React from 'react';
import type { RidgelineWeekRow } from '@shared/types';
import { formatMinutes } from '@/utils/format';

export function formatHourStart(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:00${suffix}`;
}

export interface StudyRidgelineChartProps {
  weeks: RidgelineWeekRow[];
  hoveredRidge: { week: RidgelineWeekRow; hour: number } | null;
  onHoverRidge: (next: { week: RidgelineWeekRow; hour: number } | null) => void;
}

// Serene Last.fm Playback 52-week ridgeline SVG:
// Whisper-thin muted resting strokes, calmer peaks (no wireframe pileup),
// subtle visual smoothing (hover dot + readout stay 100% exact raw minutes).
export const StudyRidgelineChart: React.FC<StudyRidgelineChartProps> = ({
  weeks,
  hoveredRidge,
  onHoverRidge,
}) => {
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
    if (rect.width <= 0) return;
    const viewX = ((e.clientX - rect.left) / rect.width) * svgW;
    const rawH = startH + Math.round(((viewX - padL) / plotW) * (hourCount - 1));
    const hour = Math.max(startH, Math.min(endH, rawH));
    onHoverRidge({ week: w, hour });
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
          onMouseLeave={() => onHoverRidge(null)}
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
                onFocus={() => onHoverRidge({ week: w, hour: Math.max(startH, w.peakHour ?? 14) })}
                onBlur={() => onHoverRidge(null)}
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
