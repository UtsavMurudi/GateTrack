import React, { useEffect, useId, useRef } from 'react';
import type { StatusTone } from './StatusDot';

export interface RangeSliderProps {
  min: number;
  max: number;
  step?: number;
  value: number;
  onChange: (value: number) => void;
  onCommit?: (value: number) => void;
  onCancel?: () => void;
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
  onCommit,
  onCancel,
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
  const dirtyRef = useRef(false);
  const latestValRef = useRef(value);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onCommitRef = useRef(onCommit);
  onCommitRef.current = onCommit;
  latestValRef.current = value;

  useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      if (dirtyRef.current && onCommitRef.current) {
        dirtyRef.current = false;
        onCommitRef.current(latestValRef.current);
      }
    };
  }, []);

  const flushCommit = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (!dirtyRef.current || !onCommitRef.current) return;
    dirtyRef.current = false;
    onCommitRef.current(latestValRef.current);
  };

  const scheduleCommit = () => {
    if (!dirtyRef.current || !onCommitRef.current) return;
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      if (!dirtyRef.current || !onCommitRef.current) return;
      dirtyRef.current = false;
      onCommitRef.current(latestValRef.current);
    }, 250);
  };

  const safeRange = max - min;
  const clamped = Math.min(max, Math.max(min, value));
  // Match native <input type="range" step={step}> thumb snapping so the gradient fill never drifts past the thumb.
  const snapped =
    step > 0
      ? Math.min(max, Math.max(min, Math.round((clamped - min) / step) * step + min))
      : clamped;
  const percent = safeRange > 0 ? ((snapped - min) / safeRange) * 100 : 0;
  const thumbRadius = 8;
  const fillStop = `calc(${percent}% + ${thumbRadius - (percent / 100) * (thumbRadius * 2)}px)`;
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
        onChange={(e) => {
          const next = Number(e.target.value);
          latestValRef.current = next;
          dirtyRef.current = true;
          onChange(next);
        }}
        onPointerUp={flushCommit}
        onPointerCancel={() => {
          if (onCancel) {
            if (timerRef.current) {
              clearTimeout(timerRef.current);
              timerRef.current = null;
            }
            dirtyRef.current = false;
            onCancel();
          } else {
            flushCommit();
          }
        }}
        onKeyUp={scheduleCommit}
        onBlur={flushCommit}
        className="slider-input"
        style={{
          background: `linear-gradient(90deg, ${accent} 0%, ${accent} ${fillStop}, var(--track-bg) ${fillStop}, var(--track-bg) 100%)`,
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
