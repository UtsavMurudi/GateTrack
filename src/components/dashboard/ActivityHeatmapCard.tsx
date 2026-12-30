import React, { useMemo, useRef, useState } from 'react';
import type { ActivityHeatmapDay } from '@shared/types';
import { formatUtcDateShort } from '@/utils/format';
import { readStringPref, writeStringPref } from '@/utils/theme';
import { SurfaceCard, PanelFrame, StatusDot } from '../ui';

export interface ActivityHeatmapCardProps {
  heatmap: ActivityHeatmapDay[];
}

type HeatmapPaletteId = 'ember' | 'github' | 'cobalt' | 'mint' | 'orchid' | 'mono';

const HEATMAP_PALETTE_KEY = 'gcc-heatmap-palette';

const HEATMAP_PALETTES: ReadonlyArray<{ id: HeatmapPaletteId; label: string; swatch: string }> = [
  { id: 'ember', label: 'Ember Glow (yellow)', swatch: '#f59e0b' },
  { id: 'github', label: 'GitHub Green', swatch: '#2ea043' },
  { id: 'cobalt', label: 'Nordic Cobalt (blue)', swatch: '#3b82f6' },
  { id: 'mint', label: 'Abyssal Mint (teal)', swatch: '#10b981' },
  { id: 'orchid', label: 'Sunset Orchid (violet)', swatch: '#d946ef' },
  { id: 'mono', label: 'Graphite (monochrome)', swatch: '#94a3b8' },
];

function isHeatmapPaletteId(value: string | null): value is HeatmapPaletteId {
  return HEATMAP_PALETTES.some((p) => p.id === value);
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function parseUtcDate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1));
}

function formatReadableDate(iso: string): string {
  return formatUtcDateShort(iso);
}

function formatDayDetail(cell: ActivityHeatmapDay): string {
  const parts: string[] = [];
  if (cell.tier === 'plus5') {
    parts.push(`+${cell.extraUnits ?? 5} over baseline`);
  } else if (cell.tier === 'plus4') {
    parts.push('+4 over baseline');
  } else if (cell.tier === 'plus3') {
    parts.push('+3 over baseline');
  } else if (cell.tier === 'plus2') {
    parts.push(`+${cell.extraUnits ?? 2} over baseline`);
  } else if (cell.tier === 'plus1') {
    parts.push('+1 over baseline');
  } else if (cell.tier === 'baseline') {
    parts.push('Baseline met');
  } else if (cell.tier === 'partial') {
    parts.push('Partial');
  }
  if (cell.lecturesDone > 0) parts.push(`${cell.lecturesDone} lecture${cell.lecturesDone === 1 ? '' : 's'}`);
  if (cell.dppsDone > 0) parts.push(`${cell.dppsDone} DPP${cell.dppsDone === 1 ? '' : 's'}`);
  if (cell.pyqsSolved > 0) parts.push(`${cell.pyqsSolved} PYQ${cell.pyqsSolved === 1 ? '' : 's'}`);
  if (cell.revisionsDone > 0) parts.push(`${cell.revisionsDone} revision${cell.revisionsDone === 1 ? '' : 's'}`);
  if (cell.blocksDone > 0) parts.push(`${cell.blocksDone} block${cell.blocksDone === 1 ? '' : 's'}`);
  const stopwatchTotal = cell.ticktickMinutes + (cell.stopwatchMinutes ?? 0);
  if (stopwatchTotal > 0) parts.push(`${stopwatchTotal}m stopwatch`);
  return parts.length === 0 ? (cell.isFuture ? 'Upcoming' : 'No study activity') : parts.join(' · ');
}

function totalUnitCount(heatmap: ActivityHeatmapDay[]): number {
  return heatmap.reduce(
    (sum, d) =>
      sum +
      Math.max(d.blocksDone, d.lecturesDone + d.dppsDone + d.revisionsDone) +
      (d.pyqsSolved > 0 ? 1 : 0) +
      (d.ticktickMinutes >= 15 || (d.stopwatchMinutes ?? 0) >= 15 ? 1 : 0),
    0,
  );
}

export const ActivityHeatmapCard: React.FC<ActivityHeatmapCardProps> = ({ heatmap }) => {
  const todayCell = heatmap.find((d) => d.isToday) ?? heatmap[heatmap.length - 1] ?? null;
  const displayYear = heatmap[0]?.date.slice(0, 4) ?? todayCell?.date.slice(0, 4) ?? '';
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [palette, setPalette] = useState<HeatmapPaletteId>(() => {
    const stored = readStringPref(HEATMAP_PALETTE_KEY);
    return isHeatmapPaletteId(stored) ? stored : 'ember';
  });
  const handleSelectPalette = (next: HeatmapPaletteId) => {
    setPalette(next);
    writeStringPref(HEATMAP_PALETTE_KEY, next);
  };
  const activeDetail = (selectedDate ? heatmap.find((d) => d.date === selectedDate) : null) ?? todayCell;
  const focusedDate = activeDetail?.date ?? todayCell?.date ?? null;
  const cellRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const totalActiveDays = heatmap.filter((d) => d.isActive).length;
  const totalActions = useMemo(() => totalUnitCount(heatmap), [heatmap]);

  // Build exact GitHub-style Sun..Sat week columns with leading padding before first day.
  const { weeks, monthLabels } = useMemo(() => {
    if (heatmap.length === 0) {
      return { weeks: [] as Array<Array<ActivityHeatmapDay | null>>, monthLabels: [] as Array<{ col: number; label: string }> };
    }
    const firstDow = parseUtcDate(heatmap[0].date).getUTCDay(); // 0=Sun..6=Sat
    const padded: Array<ActivityHeatmapDay | null> = [
      ...Array.from({ length: firstDow }, () => null),
      ...heatmap,
    ];
    const cols: Array<Array<ActivityHeatmapDay | null>> = [];
    for (let i = 0; i < padded.length; i += 7) {
      const slice = padded.slice(i, i + 7);
      while (slice.length < 7) slice.push(null);
      cols.push(slice);
    }

    const labels: Array<{ col: number; label: string }> = [];
    let lastMonth = -1;
    let lastCol = -3;
    cols.forEach((col, colIdx) => {
      // Find first non-null day in this week column to anchor month label.
      const firstReal = col.find((c) => c !== null);
      if (!firstReal) return;
      const month = Number(firstReal.date.slice(5, 7)) - 1;
      // Check if the 1st of a month lands inside this week or it's the very first column.
      const firstOfMonth = col.find((c) => c !== null && c.date.endsWith('-01'));
      const labelMonth = firstOfMonth ? Number(firstOfMonth.date.slice(5, 7)) - 1 : month;
      if ((firstOfMonth || colIdx === 0) && labelMonth !== lastMonth && colIdx - lastCol >= 2) {
        labels.push({ col: colIdx, label: MONTH_NAMES[labelMonth] ?? '' });
        lastMonth = labelMonth;
        lastCol = colIdx;
      }
    });

    return { weeks: cols, monthLabels: labels };
  }, [heatmap]);

  const monthByCol = useMemo(() => {
    const map = new Map<number, string>();
    for (const m of monthLabels) map.set(m.col, m.label);
    return map;
  }, [monthLabels]);

  const cellPositions = useMemo(() => {
    const map = new Map<string, { col: number; row: number }>();
    weeks.forEach((week, colIdx) => {
      week.forEach((cell, rowIdx) => {
        if (cell) map.set(cell.date, { col: colIdx, row: rowIdx });
      });
    });
    return map;
  }, [weeks]);

  const focusCellAt = (col: number, row: number, dir: 1 | -1 = 1) => {
    const clampedRow = Math.max(0, Math.min(6, row));
    let c = Math.max(0, Math.min(weeks.length - 1, col));
    while (c >= 0 && c < weeks.length) {
      const target = weeks[c]?.[clampedRow];
      if (target) {
        setSelectedDate(target.date);
        cellRefs.current.get(target.date)?.focus();
        return;
      }
      c += dir;
    }
  };

  const handleCellKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, date: string) => {
    const pos = cellPositions.get(date);
    if (!pos) return;
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      focusCellAt(pos.col + 1, pos.row, 1);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      focusCellAt(pos.col - 1, pos.row, -1);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      focusCellAt(pos.col, pos.row + 1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      focusCellAt(pos.col, pos.row - 1);
    } else if (e.key === 'Home') {
      e.preventDefault();
      if (heatmap[0]) {
        setSelectedDate(heatmap[0].date);
        cellRefs.current.get(heatmap[0].date)?.focus();
      }
    } else if (e.key === 'End') {
      e.preventDefault();
      const last = heatmap[heatmap.length - 1];
      if (last) {
        setSelectedDate(last.date);
        cellRefs.current.get(last.date)?.focus();
      }
    }
  };

  return (
    <SurfaceCard
      className="col-span-12"
      code="STUDY HEATMAP"
      title={`${totalActions} ${totalActions === 1 ? 'study activity' : 'study activities'}${displayYear ? ` in ${displayYear}` : ''}`}
      status={totalActiveDays > 0 ? 'olive' : 'cobalt'}
      titleBadge={
        <span className="badge badge-neutral tabular-nums">
          {totalActiveDays} active {totalActiveDays === 1 ? 'day' : 'days'}
        </span>
      }
      headerRight={
        <div className="gh-swatches" role="radiogroup" aria-label="Heatmap color palette">
          {HEATMAP_PALETTES.map((p) => {
            const isActive = p.id === palette;
            return (
              <button
                key={p.id}
                type="button"
                role="radio"
                aria-checked={isActive}
                aria-label={p.label}
                title={p.label}
                className={`gh-swatch${isActive ? ' is-active' : ''}`}
                style={{ '--swatch-color': p.swatch } as React.CSSProperties}
                onClick={() => handleSelectPalette(p.id)}
              />
            );
          })}
        </div>
      }
    >
      <PanelFrame padding="md" className="gh-heatmap-panel flex-col gap-3" data-heatmap-palette={palette}>
        <div className="mobile-swipe-hint">Swipe calendar →</div>
        <div className="gh-heatmap-scroll">
          <div className="gh-heatmap-outer" role="region" aria-label={`${displayYear ? `${displayYear} ` : ''}study heatmap`}>
            {/* Top month labels row */}
            <div className="gh-months-row" aria-hidden="true">
              <div className="gh-day-spacer" />
              <div
                className="gh-months-track"
                style={{ gridTemplateColumns: `repeat(${Math.max(1, weeks.length)}, minmax(12px, 1fr))` }}
              >
                {weeks.map((_, colIdx) => (
                  <span key={colIdx} className="gh-month-label">
                    {monthByCol.get(colIdx) ?? ''}
                  </span>
                ))}
              </div>
            </div>

            {/* Body: left weekday labels + 7xN Sun-Sat tile grid */}
            <div className="gh-body-row">
              <div className="gh-day-labels" aria-hidden="true">
                <span />
                <span>Mon</span>
                <span />
                <span>Wed</span>
                <span />
                <span>Fri</span>
                <span />
              </div>

              <div
                className="gh-grid"
                role="group"
                aria-label="Study activity calendar (use arrow keys to navigate days)"
                style={{ gridTemplateColumns: `repeat(${Math.max(1, weeks.length)}, minmax(12px, 1fr))` }}
              >
                {weeks.map((week, wIdx) => (
                  <div key={wIdx} className="gh-col">
                    {week.map((cell, rIdx) => {
                      if (!cell) {
                        return (
                          <span
                            key={`pad-${wIdx}-${rIdx}`}
                            className="gh-cell gh-cell-empty-pad"
                            aria-hidden="true"
                          />
                        );
                      }
                      const readable = formatReadableDate(cell.date);
                      const detail = formatDayDetail(cell);
                      const aria = `${detail} on ${readable}`;
                      const cls = [
                        'gh-cell',
                        `foil-lvl-${cell.level}`,
                        cell.isFuture && !cell.isActive ? 'gh-future' : '',
                        cell.isToday ? 'gh-today' : '',
                        activeDetail?.date === cell.date ? 'gh-selected' : '',
                      ]
                        .filter(Boolean)
                        .join(' ');
                      return (
                        <button
                          key={cell.date}
                          ref={(el) => {
                            if (el) cellRefs.current.set(cell.date, el);
                            else cellRefs.current.delete(cell.date);
                          }}
                          type="button"
                          tabIndex={focusedDate === cell.date ? 0 : -1}
                          aria-label={aria}
                          title={aria}
                          className={cls}
                          onKeyDown={(e) => handleCellKeyDown(e, cell.date)}
                          onMouseEnter={() => setSelectedDate(cell.date)}
                          onFocus={() => setSelectedDate(cell.date)}
                          onClick={() => setSelectedDate(cell.date)}
                        />
                      );
                    })}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>

        <div className="flex-between flex-wrap gap-2" style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: '10px' }}>
          <div className="font-mono-tech text-muted tabular-nums" style={{ fontSize: '11.5px', display: 'flex', alignItems: 'center', gap: '7px' }}>
            <StatusDot color={activeDetail?.isActive ? 'olive' : 'off'} />
            {activeDetail ? (
              <span>
                <strong className="text-bright">
                  {formatDayDetail(activeDetail)}
                </strong>{' '}
                on {formatReadableDate(activeDetail.date)}
              </span>
            ) : (
              'Hover or focus any tile to inspect activity'
            )}
          </div>
          <div className="flex-row gap-3 flex-wrap" style={{ alignItems: 'center' }}>
            <div className="flex-row" style={{ gap: '4px', alignItems: 'center' }} title="Some activity logged, below full daily baseline">
              <span className="gh-cell gh-legend foil-lvl-1" aria-hidden="true" />
              <span className="font-mono-tech text-dim" style={{ fontSize: '11px' }}>Partial</span>
            </div>
            <div className="flex-row" style={{ gap: '4px', alignItems: 'center' }} title="Completed all scheduled baseline blocks for the day">
              <span className="gh-cell gh-legend foil-lvl-2" aria-hidden="true" />
              <span className="font-mono-tech text-dim" style={{ fontSize: '11px' }}>Base</span>
            </div>
            <div className="flex-row" style={{ gap: '4px', alignItems: 'center' }}>
              <span className="font-mono-tech text-dim" style={{ fontSize: '11px' }}>Less</span>
              <span className="gh-cell gh-legend foil-lvl-3" title="+1 extra beyond baseline" aria-label="+1 extra beyond baseline" />
              <span className="gh-cell gh-legend foil-lvl-4" title="+2 extra beyond baseline" aria-label="+2 extra beyond baseline" />
              <span className="gh-cell gh-legend foil-lvl-5" title="+3 extra beyond baseline" aria-label="+3 extra beyond baseline" />
              <span className="gh-cell gh-legend foil-lvl-6" title="+4 extra beyond baseline" aria-label="+4 extra beyond baseline" />
              <span className="gh-cell gh-legend foil-lvl-7" title="+5+ extra beyond baseline" aria-label="+5+ extra beyond baseline" />
              <span className="font-mono-tech text-dim" style={{ fontSize: '11px' }}>More</span>
            </div>
          </div>
        </div>
      </PanelFrame>
    </SurfaceCard>
  );
};
