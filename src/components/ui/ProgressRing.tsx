import React from 'react';
import type { StatusTone } from './StatusDot';

export function strokeForTone(color: Exclude<StatusTone, 'off'>): string {
  switch (color) {
    case 'olive':
      return 'var(--status-positive)';
    case 'amber':
      return 'var(--status-warning)';
    case 'red':
      return 'var(--status-negative)';
    default:
      return 'var(--accent-ink)';
  }
}

export interface ProgressRingProps {
  percent: number; // 0..100
  color?: Exclude<StatusTone, 'off'>;
  label?: string;
  valueText?: string;
  subText?: string;
  size?: number;
  ariaLabel?: string;
  variant?: 'hero' | 'compact';
}

export const ProgressRing: React.FC<ProgressRingProps> = ({
  percent,
  color = 'cobalt',
  label,
  valueText,
  subText,
  size,
  ariaLabel,
  variant = 'compact',
}) => {
  const isHero = variant === 'hero';
  const resolvedSize = size ?? (isHero ? 128 : 82);
  const clamped = Math.max(0, Math.min(100, percent));
  const strokeWidth = Math.max(isHero ? 7 : 6, Math.round(resolvedSize * (isHero ? 0.068 : 0.08)));
  const radius = (resolvedSize - strokeWidth * 2) / 2;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - clamped / 100);
  const stroke = strokeForTone(color);

  return (
    <div
      className="ring-wrap"
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(clamped)}
      aria-label={ariaLabel ?? label ?? subText ?? 'Progress'}
    >
      <div className="ring-stage" style={{ width: resolvedSize, height: resolvedSize }}>
        <svg
          width={resolvedSize}
          height={resolvedSize}
          viewBox={`0 0 ${resolvedSize} ${resolvedSize}`}
          style={{ transform: 'rotate(-90deg)' }}
          aria-hidden="true"
        >
          <circle
            cx={resolvedSize / 2}
            cy={resolvedSize / 2}
            r={radius}
            fill="none"
            stroke="var(--track-bg)"
            strokeWidth={strokeWidth}
          />
          <circle
            cx={resolvedSize / 2}
            cy={resolvedSize / 2}
            r={radius}
            fill="none"
            stroke={stroke}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
            style={{ transition: 'stroke-dashoffset 240ms var(--spring)' }}
          />
        </svg>
        <div className="ring-center" style={{ padding: '0 8px' }}>
          <span
            className="tabular-nums"
            style={{
              fontSize: isHero
                ? Math.round(resolvedSize * (String(valueText ?? '').length >= 6 ? 0.19 : 0.25))
                : Math.max(
                    11,
                    Math.round(resolvedSize * (String(valueText ?? '').length >= 6 ? 0.135 : 0.165)),
                  ),
              fontWeight: 700,
              letterSpacing: isHero ? '-0.03em' : '-0.02em',
              lineHeight: isHero ? 1 : 1.1,
              color: 'var(--text-primary)',
              whiteSpace: 'nowrap',
            }}
          >
            {valueText ?? `${Math.round(clamped)}%`}
          </span>
          {subText && (
            <span
              className={isHero ? undefined : 'ring-sub tabular-nums'}
              style={
                isHero
                  ? {
                      fontSize: 11,
                      fontWeight: 600,
                      letterSpacing: '0.08em',
                      textTransform: 'uppercase',
                      color: 'var(--text-tertiary)',
                      marginTop: 5,
                    }
                  : { fontSize: 10, lineHeight: 1.15 }
              }
            >
              {subText}
            </span>
          )}
        </div>
      </div>
      {label && <span className="ring-label">{label}</span>}
    </div>
  );
};
