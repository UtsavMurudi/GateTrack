import React from 'react';

export type StatusTone = 'amber' | 'olive' | 'cobalt' | 'red' | 'off';

export interface StatusDotProps {
  color: StatusTone;
  label?: string;
  pulse?: boolean;
  className?: string;
  title?: string;
}

export const StatusDot: React.FC<StatusDotProps> = ({
  color,
  label,
  pulse = false,
  className = '',
  title,
}) => {
  const dotClass = `status-dot status-${color}${pulse ? ' status-pulse' : ''}`;

  if (!label) {
    return (
      <span
        className={className ? `${dotClass} ${className}` : dotClass}
        aria-hidden="true"
        title={title}
      />
    );
  }

  return (
    <span className={`status-wrap ${className}`.trim()} title={title}>
      <span className={dotClass} aria-hidden="true" />
      <span className="status-label">{label}</span>
    </span>
  );
};
