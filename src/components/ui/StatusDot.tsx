import React from 'react';

export type StatusTone = 'amber' | 'olive' | 'cobalt' | 'red' | 'off';

export interface StatusDotProps {
  color: StatusTone;
  customColor?: string;
  label?: string;
  pulse?: boolean;
  className?: string;
  title?: string;
}

export const StatusDot: React.FC<StatusDotProps> = ({
  color,
  customColor,
  label,
  pulse = false,
  className = '',
  title,
}) => {
  const dotClass = customColor
    ? `status-dot${pulse ? ' status-pulse' : ''}`
    : `status-dot status-${color}${pulse ? ' status-pulse' : ''}`;
  const dotStyle = customColor
    ? {
        background: customColor,
        outline: `2px solid color-mix(in srgb, ${customColor} 24%, transparent)`,
      }
    : undefined;

  if (!label) {
    return (
      <span
        className={className ? `${dotClass} ${className}` : dotClass}
        style={dotStyle}
        aria-hidden="true"
        title={title}
      />
    );
  }

  return (
    <span className={`status-wrap ${className}`.trim()} title={title}>
      <span className={dotClass} style={dotStyle} aria-hidden="true" />
      <span className="status-label">{label}</span>
    </span>
  );
};
