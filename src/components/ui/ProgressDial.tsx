import React from 'react';
import { ProgressRing } from './ProgressRing';
import type { StatusTone } from './StatusDot';

export interface ProgressDialProps {
  value: string | number;
  sublabel?: string;
  progress: number; // 0..1
  size?: number;
  color?: Exclude<StatusTone, 'off'>;
  ariaLabel?: string;
}

export const ProgressDial: React.FC<ProgressDialProps> = ({
  value,
  sublabel,
  progress,
  size = 128,
  color = 'cobalt',
  ariaLabel,
}) => (
  <ProgressRing
    variant="hero"
    percent={progress * 100}
    valueText={String(value)}
    subText={sublabel}
    size={size}
    color={color}
    ariaLabel={ariaLabel ?? sublabel ?? 'Progress'}
  />
);
