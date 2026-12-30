import React, { useEffect, useMemo, useRef, useState } from 'react';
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

const WHEEL_SIZE = 256;
const WHEEL_CX = WHEEL_SIZE / 2;
const WHEEL_CY = WHEEL_SIZE / 2;
const INNER_R = 46;
const OUTER_MAX_R = 122;
const MORPH_MS = 220;
const SWEEP_STAGGER_MS = 40; // Total animation caps at 260ms per DESIGN.md motion grammar.

function computeTargetRadii(hourlyMinutes: number[], clockMax: number): number[] {
  const safeMax = Math.max(clockMax, 1);
  return Array.from({ length: 24 }, (_, h) => {
    const mins = hourlyMinutes[h] ?? 0;
    if (mins <= 0) return INNER_R;
    return INNER_R + Math.max(10, (mins / safeMax) * (OUTER_MAX_R - INNER_R));
  });
}

function easeOutCubic(t: number): number {
  return 1 - (1 - t) ** 3;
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
  const targetRadii = useMemo(
    () => computeTargetRadii(hourlyMinutes, clockMax),
    [hourlyMinutes, clockMax],
  );
  const targetRadiiRef = useRef<number[]>(targetRadii);
  targetRadiiRef.current = targetRadii;
  const targetKey = targetRadii.map((r) => r.toFixed(2)).join(',');
  const [displayRadii, setDisplayRadii] = useState<number[]>(() => targetRadii);
  const currentRadiiRef = useRef<number[]>(targetRadii);
  const prevKeyRef = useRef<string>(targetKey);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    if (targetKey === prevKeyRef.current) return;
    prevKeyRef.current = targetKey;
    const goalRadii = targetRadiiRef.current;

    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    const reducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (reducedMotion) {
      currentRadiiRef.current = goalRadii;
      setDisplayRadii(goalRadii);
      return;
    }

    const fromRadii = currentRadiiRef.current.slice();
    const startTs = performance.now();

    const step = (now: number) => {
      const elapsed = now - startTs;
      let done = true;
      const next = goalRadii.map((toR, h) => {
        const delay = (h / 23) * SWEEP_STAGGER_MS;
        const localT = (elapsed - delay) / MORPH_MS;
        if (localT <= 0) {
          done = false;
          return fromRadii[h] ?? INNER_R;
        }
        if (localT >= 1) return toR;
        done = false;
        const eased = easeOutCubic(localT);
        const startR = fromRadii[h] ?? INNER_R;
        return startR + (toR - startR) * eased;
      });
      currentRadiiRef.current = next;
      setDisplayRadii(next);
      if (!done) {
        rafRef.current = requestAnimationFrame(step);
      } else {
        rafRef.current = null;
      }
    };

    rafRef.current = requestAnimationFrame(step);
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [targetKey]);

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
      viewBox={`0 0 ${WHEEL_SIZE} ${WHEEL_SIZE}`}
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
            d={annularWedgePath(WHEEL_CX, WHEEL_CY, INNER_R, OUTER_MAX_R, startDeg, endDeg)}
            fill="var(--rpt-wheel-empty)"
            stroke="var(--rpt-wheel-gap)"
            strokeWidth={1.4}
          />
        );
      })}

      {/* Active slices colored by exact Last.fm time-of-day cosine sweep */}
      {Array.from({ length: 24 }, (_, h) => {
        const mins = hourlyMinutes[h] ?? 0;
        const startDeg = h * 15;
        const endDeg = (h + 1) * 15;
        const outerR = displayRadii[h] ?? INNER_R;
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
              d={annularWedgePath(WHEEL_CX, WHEEL_CY, INNER_R, OUTER_MAX_R, startDeg, endDeg)}
              fill="transparent"
            />
            {outerR > INNER_R + 0.35 && (
              <path
                d={annularWedgePath(WHEEL_CX, WHEEL_CY, INNER_R, outerR, startDeg, endDeg)}
                fill={hourColor(h)}
                stroke="var(--rpt-wheel-gap)"
                strokeWidth={1.4}
              />
            )}
          </g>
        );
      })}

      {/* Clean inner hub with minimal 00 / 06 / 12 / 18 numerals just like Last.fm */}
      <circle cx={WHEEL_CX} cy={WHEEL_CY} r={INNER_R - 0.5} fill="var(--rpt-hub-bg)" />
      <text
        x={WHEEL_CX}
        y={WHEEL_CY - 26}
        textAnchor="middle"
        fontFamily="var(--font-mono)"
        fontSize={10}
        fontWeight={600}
        fill="var(--text-secondary)"
      >
        00
      </text>
      <text
        x={WHEEL_CX + 28}
        y={WHEEL_CY + 3.5}
        textAnchor="middle"
        fontFamily="var(--font-mono)"
        fontSize={10}
        fontWeight={600}
        fill="var(--text-secondary)"
      >
        06
      </text>
      <text
        x={WHEEL_CX}
        y={WHEEL_CY + 33}
        textAnchor="middle"
        fontFamily="var(--font-mono)"
        fontSize={10}
        fontWeight={600}
        fill="var(--text-secondary)"
      >
        12
      </text>
      <text
        x={WHEEL_CX - 28}
        y={WHEEL_CY + 3.5}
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
