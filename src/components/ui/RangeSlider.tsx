import React, { useId } from 'react';
import type { StatusTone } from './StatusDot';

export interface RangeSliderProps {
  min: number;
  max: number;
  step?: number;
  value: number;
  onChange: (value: number) => void;
  label?: string;
  labelEnd?: React.ReactNode;
  valueDisplay?: string;
  footerLeft?: string;
  footerRight?: string;
  accentColor?: Exclude<StatusTone, 'off'>;
  disabled?: boolean;
  className?: string;
}

function fillVar(color: Exclude<StatusTone, 'off'>): string {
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

export const RangeSlider: React.FC<RangeSliderProps> = ({
  min,
  max,
  step = 1,
  value,
  onChange,
  label,
  labelEnd,
  valueDisplay,
  footerLeft,
  footerRight,
  accentColor = 'cobalt',
  disabled = false,
  className = '',
}) => {
  const inputId = useId();
  const safeRange = max - min;
  const clamped = Math.min(max, Math.max(min, value));
  const percent = safeRange > 0 ? ((clamped - min) / safeRange) * 100 : 0;
  const accent = fillVar(accentColor);

  return (
    <div className={`slider-wrap ${className}`.trim()}>
      {(label || labelEnd || valueDisplay) && (
        <div className="slider-top">
          {label || labelEnd ? (
            <span className="flex-row gap-1" style={{ alignItems: 'center' }}>
              {label && (
                <label htmlFor={inputId} className="slider-label">
                  {label}
                </label>
              )}
              {labelEnd}
            </span>
          ) : (
            <span />
          )}
          {valueDisplay && <span className="slider-value" style={{ color: accent }}>{valueDisplay}</span>}
        </div>
      )}

      <input
        id={inputId}
        type="range"
        min={min}
        max={max}
        step={step}
        value={clamped}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
        className="slider-input"
        style={{
          background: `linear-gradient(90deg, ${accent} 0%, ${accent} ${percent}%, var(--track-bg) ${percent}%, var(--track-bg) 100%)`,
        }}
        {...(label ? {} : { 'aria-label': 'Slider control' })}
      />

      {(footerLeft || footerRight) && (
        <div className="slider-footer">
          <span>{footerLeft ?? ''}</span>
          <span>{footerRight ?? ''}</span>
        </div>
      )}
    </div>
  );
};
