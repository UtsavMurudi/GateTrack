import React, { useMemo, useState } from 'react';
import type { ActivityHeatmapDay } from '@shared/types';
import { formatUtcDateShort } from '@/utils/format';
import { SurfaceCard, PanelFrame, StatusDot } from '../ui';

export interface ActivityHeatmapCardProps {
  heatmap: ActivityHeatmapDay[];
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
  } else if (cell.tier === 'partial' && !cell.isPenalty) {
    parts.push('Partial');
  }
  if (cell.lecturesDone > 0) parts.push(`${cell.lecturesDone} lecture${cell.lecturesDone === 1 ? '' : 's'}`);
  if (cell.dppsDone > 0) parts.push(`${cell.dppsDone} DPP${cell.dppsDone === 1 ? '' : 's'}`);
  if (cell.pyqsSolved > 0) parts.push(`${cell.pyqsSolved} PYQ${cell.pyqsSolved === 1 ? '' : 's'}`);
  if (cell.revisionsDone > 0) parts.push(`${cell.revisionsDone} revision${cell.revisionsDone === 1 ? '' : 's'}`);
  if (cell.blocksDone > 0) parts.push(`${cell.blocksDone} block${cell.blocksDone === 1 ? '' : 's'}`);
  const stopwatchTotal = cell.ticktickMinutes + (cell.stopwatchMinutes ?? 0);
  if (stopwatchTotal > 0) parts.push(`${stopwatchTotal}m stopwatch`);
  if (cell.isPenalty && (cell.missedBlocks ?? 0) > 0) {
    parts.push(`MISSED ${cell.missedBlocks} block${cell.missedBlocks === 1 ? '' : 's'}`);
  }
  return parts.length === 0 ? 'No study activity' : parts.join(' · ');
}

function totalUnitCount(heatmap: ActivityHeatmapDay[]): number {
  return heatmap.reduce(
    (sum, d) =>
      sum +
      d.lecturesDone +
      d.dppsDone +
      d.revisionsDone +
      d.blocksDone +
      (d.pyqsSolved > 0 ? 1 : 0) +
      (d.ticktickMinutes + (d.stopwatchMinutes ?? 0) >= 15 ? 1 : 0),
    0,
  );
}

export const ActivityHeatmapCard: React.FC<ActivityHeatmapCardProps> = ({ heatmap }) => {
  const todayCell = heatmap[heatmap.length - 1] ?? null;
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const activeDetail = (selectedDate ? heatmap.find((d) => d.date === selectedDate) : null) ?? todayCell;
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

  return (
    <SurfaceCard
      className="col-span-12"
      code="CONTRIBUTION GRAPH · EARNED FOIL"
      title={`${totalActions} study activities in the last year`}
      status={totalActiveDays > 0 ? 'olive' : 'cobalt'}
      titleBadge={
        <span className="badge badge-neutral tabular-nums">
          {totalActiveDays} active {totalActiveDays === 1 ? 'day' : 'days'}
        </span>
      }
    >
      <PanelFrame padding="md" className="flex-col gap-3">
        <div className="gh-heatmap-scroll">
          <div className="gh-heatmap-outer" role="region" aria-label="Yearly study activity heatmap">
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
                role="grid"
                aria-label="Study activity calendar grid"
                style={{ gridTemplateColumns: `repeat(${Math.max(1, weeks.length)}, minmax(12px, 1fr))` }}
              >
                {weeks.map((week, wIdx) => (
                  <div key={wIdx} className="gh-col" role="row">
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
                        cell.isPenalty ? 'foil-penalty' : `foil-lvl-${cell.level}`,
                        cell.isToday ? 'gh-today' : '',
                        activeDetail?.date === cell.date ? 'gh-selected' : '',
                      ]
                        .filter(Boolean)
                        .join(' ');
                      return (
                        <button
                          key={cell.date}
                          type="button"
                          role="gridcell"
                          aria-label={aria}
                          title={aria}
                          className={cls}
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
            <StatusDot color={activeDetail?.isPenalty ? 'red' : activeDetail?.isActive ? 'olive' : 'off'} />
            {activeDetail ? (
              <span>
                <strong className={activeDetail.isPenalty ? 'text-red' : 'text-bright'}>
                  {formatDayDetail(activeDetail)}
                </strong>{' '}
                on {formatReadableDate(activeDetail.date)}
              </span>
            ) : (
              'Hover or focus any tile to inspect activity'
            )}
          </div>
          <div className="flex-row gap-3 flex-wrap" style={{ alignItems: 'center' }}>
            <div className="flex-row" style={{ gap: '4px', alignItems: 'center' }} title="Closed or past day with unfinished scheduled blocks">
              <span className="gh-cell gh-legend foil-penalty" aria-hidden="true" />
              <span className="font-mono-tech text-dim" style={{ fontSize: '10.5px' }}>Missed</span>
            </div>
            <div className="flex-row" style={{ gap: '4px', alignItems: 'center' }} title="Some activity logged, below full daily baseline">
              <span className="gh-cell gh-legend foil-lvl-1" aria-hidden="true" />
              <span className="font-mono-tech text-dim" style={{ fontSize: '10.5px' }}>Partial</span>
            </div>
            <div className="flex-row" style={{ gap: '4px', alignItems: 'center' }} title="Completed all scheduled baseline blocks for the day">
              <span className="gh-cell gh-legend foil-lvl-2" aria-hidden="true" />
              <span className="font-mono-tech text-dim" style={{ fontSize: '10.5px' }}>Base</span>
            </div>
            <div className="flex-row" style={{ gap: '4px', alignItems: 'center' }} title="1 extra lecture, DPP, or revision beyond baseline">
              <span className="gh-cell gh-legend foil-lvl-3" aria-hidden="true" />
              <span className="font-mono-tech text-dim" style={{ fontSize: '10.5px' }}>+1</span>
            </div>
            <div className="flex-row" style={{ gap: '4px', alignItems: 'center' }} title="2 extra lectures, DPPs, or revisions beyond baseline">
              <span className="gh-cell gh-legend foil-lvl-4" aria-hidden="true" />
              <span className="font-mono-tech text-dim" style={{ fontSize: '10.5px' }}>+2</span>
            </div>
            <div className="flex-row" style={{ gap: '4px', alignItems: 'center' }} title="3 extra lectures, DPPs, or revisions beyond baseline">
              <span className="gh-cell gh-legend foil-lvl-5" aria-hidden="true" />
              <span className="font-mono-tech text-dim" style={{ fontSize: '10.5px' }}>+3</span>
            </div>
            <div className="flex-row" style={{ gap: '4px', alignItems: 'center' }} title="4 extra lectures, DPPs, or revisions beyond baseline">
              <span className="gh-cell gh-legend foil-lvl-6" aria-hidden="true" />
              <span className="font-mono-tech text-dim" style={{ fontSize: '10.5px' }}>+4</span>
            </div>
            <div className="flex-row" style={{ gap: '4px', alignItems: 'center' }} title="5+ extra lectures, DPPs, or revisions beyond baseline">
              <span className="gh-cell gh-legend foil-lvl-7" aria-hidden="true" />
              <span className="font-mono-tech text-dim" style={{ fontSize: '10.5px' }}>+5+</span>
            </div>
          </div>
        </div>
      </PanelFrame>
    </SurfaceCard>
  );
};
