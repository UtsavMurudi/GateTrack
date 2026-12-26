import React from 'react';
import { formatMinutes } from '@/utils/format';

export function formatHourRange(hour: number): string {
  const h1 = ((hour % 24) + 24) % 24;
  const h2 = (h1 + 1) % 24;
  const s1 = h1 >= 12 ? 'PM' : 'AM';
  const s2 = h2 >= 12 ? 'PM' : 'AM';
  const n1 = h1 % 12 === 0 ? 12 : h1 % 12;
  const n2 = h2 % 12 === 0 ? 12 : h2 % 12;
  return s1 === s2 ? `${n1}–${n2} ${s2}` : `${n1} ${s1}–${n2} ${s2}`;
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

export interface StudyClockWheelProps {
  hourlyMinutes: number[];
  clockMax: number;
  hoveredHour: number | null;
  onHoverHour: (hour: number | null) => void;
}

// Exact Last.fm 24-slice solid circular clock wheel:
// Each wedge is a flat solid color based on time-of-day (midnight = deepest cobalt #0066ff,
// 6 AM / 6 PM = mid sky #63acff, noon = palest ice-blue #c6e2ff).
export const StudyClockWheel: React.FC<StudyClockWheelProps> = ({
  hourlyMinutes,
  clockMax,
  hoveredHour,
  onHoverHour,
}) => {
  const size = 256;
  const cx = size / 2;
  const cy = size / 2;
  const innerR = 46;
  const outerMaxR = 122;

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
      {hourlyMinutes.map((mins, h) => {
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
            onMouseEnter={() => onHoverHour(h)}
            onMouseLeave={() => onHoverHour(null)}
            onFocus={() => onHoverHour(h)}
            onBlur={() => onHoverHour(null)}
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
