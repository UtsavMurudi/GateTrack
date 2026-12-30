import React from 'react';

export interface SparklinePoint {
  label: string;
  value: number;
  detail?: string;
}

export interface SparklineProps {
  data: SparklinePoint[];
  variant?: 'bar' | 'line';
  height?: number;
  color?: string;
  ariaLabel: string;
  referenceValue?: number;
}

export const Sparkline: React.FC<SparklineProps> = ({
  data,
  variant = 'bar',
  height = 56,
  color = 'var(--sky-pop)',
  ariaLabel,
  referenceValue,
}) => {
  if (data.length === 0) return null;
  const maxVal = Math.max(
    ...data.map((d) => d.value),
    referenceValue ?? 0,
    1,
  );
  const width = 260;
  const padY = 6;
  const innerH = height - padY * 2;

  if (variant === 'line') {
    const stepX = data.length > 1 ? width / (data.length - 1) : 0;
    const pts = data.map((d, i) => {
      const x = data.length > 1 ? i * stepX : width / 2;
      const y = padY + innerH - (d.value / maxVal) * innerH;
      return { x, y, d };
    });
    const pathD = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
    const refY = referenceValue !== undefined
      ? padY + innerH - (referenceValue / maxVal) * innerH
      : null;
    return (
      <svg
        viewBox={`0 0 ${width} ${height}`}
        width="100%"
        height={height}
        role="img"
        aria-label={ariaLabel}
        style={{ display: 'block', overflow: 'visible' }}
      >
        {refY !== null && (
          <line
            x1={0}
            y1={refY}
            x2={width}
            y2={refY}
            stroke="var(--surface-line)"
            strokeDasharray="3 3"
            strokeWidth={1}
          />
        )}
        <path d={pathD} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {pts.map((p) => (
          <circle key={p.d.label} cx={p.x} cy={p.y} r={3} fill={color}>
            <title>{p.d.detail ?? `${p.d.label}: ${p.d.value}`}</title>
          </circle>
        ))}
      </svg>
    );
  }

  const gap = data.length > 16 ? 2 : 6;
  const barW = Math.max(1, (width - gap * (data.length - 1)) / data.length);
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      width="100%"
      height={height}
      role="img"
      aria-label={ariaLabel}
      style={{ display: 'block' }}
    >
      {data.map((d, i) => {
        const barH = d.value > 0 ? Math.max(4, (d.value / maxVal) * innerH) : 2;
        const x = i * (barW + gap);
        const y = padY + innerH - barH;
        return (
          <g key={d.label}>
            <rect
              x={x}
              y={y}
              width={barW}
              height={barH}
              rx={3}
              fill={d.value > 0 ? color : 'var(--track-bg)'}
              style={{ transition: 'height 220ms var(--spring), y 220ms var(--spring)' }}
            >
              <title>{d.detail ?? `${d.label}: ${d.value}`}</title>
            </rect>
          </g>
        );
      })}
    </svg>
  );
};
