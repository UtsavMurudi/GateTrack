import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';

export interface YearMultiSelectProps {
  availableYears: number[];
  selectedYears: number[];
  onChange: (next: number[]) => void;
  ariaLabel?: string;
}

export const YearMultiSelect: React.FC<YearMultiSelectProps> = ({
  availableYears,
  selectedYears,
  onChange,
  ariaLabel = 'Filter by years',
}) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const sortedSelected = [...selectedYears].sort((a, b) => b - a);
  const triggerLabel =
    sortedSelected.length === 0
      ? 'All years'
      : sortedSelected.length === 1
        ? String(sortedSelected[0])
        : sortedSelected.length === 2
          ? sortedSelected.join(', ')
          : `${sortedSelected.length} years`;

  const toggleYear = (yr: number) => {
    const next = selectedYears.includes(yr)
      ? selectedYears.filter((y) => y !== yr)
      : [...selectedYears, yr];
    onChange(next.sort((a, b) => b - a));
  };

  const applyLastN = (n: number) => {
    onChange(availableYears.slice(0, n));
  };

  const applySince = (minYear: number) => {
    onChange(availableYears.filter((y) => y >= minYear));
  };

  return (
    <div ref={rootRef} style={{ position: 'relative', display: 'inline-block' }}>
      <button
        type="button"
        className="field-select flex-between gap-2 tabular-nums"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        style={{
          minWidth: '124px',
          width: 'auto',
          cursor: 'pointer',
          paddingRight: '10px',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          ...(sortedSelected.length > 0
            ? { borderColor: 'var(--control-selected-line)' }
            : {}),
        }}
      >
        <span>{triggerLabel}</span>
        <ChevronDown
          size={13}
          style={{
            opacity: 0.75,
            transform: open ? 'rotate(180deg)' : 'none',
            transition: 'transform 140ms ease',
          }}
        />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Select exam years"
          className="flex-col gap-2"
          style={{
            position: 'absolute',
            top: 'calc(100% + 6px)',
            left: 0,
            zIndex: 60,
            width: '264px',
            maxWidth: 'calc(100vw - 32px)',
            padding: '10px',
            background: 'var(--bg-container)',
            border: '1px solid var(--control-line)',
            borderRadius: 'var(--radius-panel)',
            boxShadow: '0 12px 28px rgba(0, 0, 0, 0.35)',
          }}
        >
          <div className="flex-row gap-1 flex-wrap" style={{ alignItems: 'center' }}>
            <button
              type="button"
              className="declutter-chip"
              onClick={() => applyLastN(5)}
            >
              Last 5
            </button>
            <button
              type="button"
              className="declutter-chip"
              onClick={() => applyLastN(10)}
            >
              Last 10
            </button>
            <button
              type="button"
              className="declutter-chip"
              onClick={() => applySince(2015)}
            >
              2015+
            </button>
            <button
              type="button"
              className="declutter-chip"
              disabled={selectedYears.length === 0}
              onClick={() => onChange([])}
            >
              Clear
            </button>
          </div>

          {availableYears.length === 0 ? (
            <span className="font-mono-tech" style={{ fontSize: '11px', color: 'var(--text-tertiary)' }}>
              No indexed years yet.
            </span>
          ) : (
            <div
              role="listbox"
              aria-multiselectable="true"
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
                gap: '5px',
                maxHeight: '220px',
                overflowY: 'auto',
                paddingRight: '2px',
              }}
            >
              {availableYears.map((yr) => {
                const active = selectedYears.includes(yr);
                return (
                  <button
                    key={yr}
                    type="button"
                    role="option"
                    aria-selected={active}
                    onClick={() => toggleYear(yr)}
                    className="font-mono-tech tabular-nums"
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '3px',
                      padding: '5px 4px',
                      fontSize: '11.5px',
                      fontWeight: active ? 700 : 500,
                      borderRadius: '6px',
                      cursor: 'pointer',
                      border: active
                        ? '1px solid var(--control-selected-line)'
                        : '1px solid var(--border-subtle)',
                      background: active ? 'var(--control-selected)' : 'var(--bg-canvas)',
                      color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                    }}
                  >
                    {active && <Check size={10} />}
                    {yr}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
