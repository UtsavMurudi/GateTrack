import React, { useState } from 'react';
import type { ActivityHeatmapDay } from '@shared/types';
import { SurfaceCard, PanelFrame, StatusDot } from '../ui';

export interface ActivityHeatmapCardProps {
  heatmap: ActivityHeatmapDay[];
}

function formatDayDetail(cell: ActivityHeatmapDay): string {
  const parts: string[] = [];
  if (cell.lecturesDone > 0) parts.push(`${cell.lecturesDone} lec`);
  if (cell.dppsDone > 0) parts.push(`${cell.dppsDone} DPP`);
  if (cell.pyqsSolved > 0) parts.push(`${cell.pyqsSolved} PYQ`);
  if (cell.revisionsDone > 0) parts.push(`${cell.revisionsDone} rev`);
  if (cell.blocksDone > 0) parts.push(`${cell.blocksDone} blk`);
  if (cell.ticktickMinutes > 0) parts.push(`${cell.ticktickMinutes}m TT`);
  return parts.length === 0 ? 'No logged activity' : parts.join(' · ');
}

export const ActivityHeatmapCard: React.FC<ActivityHeatmapCardProps> = ({ heatmap }) => {
  const todayCell = heatmap[heatmap.length - 1] ?? null;
  const [selected, setSelected] = useState<ActivityHeatmapDay | null>(null);
  const activeDetail = selected ?? todayCell;
  const totalActiveDays = heatmap.filter((d) => d.isActive).length;

  const weeks: ActivityHeatmapDay[][] = [];
  for (let i = 0; i < heatmap.length; i += 7) {
    weeks.push(heatmap.slice(i, i + 7));
  }

  return (
    <SurfaceCard
      className="col-span-7"
      code="CONSISTENCY · 16 WEEKS"
      title="Study Heatmap"
      status={totalActiveDays > 0 ? 'olive' : 'cobalt'}
      titleBadge={
        <span className="badge badge-neutral tabular-nums">
          {totalActiveDays} active days (16w)
        </span>
      }
    >
      <PanelFrame padding="md" className="flex-col gap-3">
        <div
          className="heatmap-grid"
          role="grid"
          aria-label="16-week study activity heatmap"
        >
          {weeks.map((week, wIdx) => (
            <div key={wIdx} className="heatmap-col" role="row">
              {week.map((cell) => {
                const label = `${cell.date}: ${formatDayDetail(cell)}`;
                const cls = [
                  'heatmap-cell',
                  `heatmap-lvl-${cell.level}`,
                  cell.isToday ? 'heatmap-today' : '',
                  activeDetail?.date === cell.date ? 'heatmap-selected' : '',
                ]
                  .filter(Boolean)
                  .join(' ');
                return (
                  <button
                    key={cell.date}
                    type="button"
                    role="gridcell"
                    aria-label={label}
                    title={label}
                    className={cls}
                    onMouseEnter={() => setSelected(cell)}
                    onFocus={() => setSelected(cell)}
                    onClick={() => setSelected(cell)}
                  />
                );
              })}
            </div>
          ))}
        </div>

        <div className="flex-between flex-wrap gap-2" style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: '10px' }}>
          <div className="font-mono-tech text-muted tabular-nums" style={{ fontSize: '11px' }}>
            {activeDetail ? (
              <>
                <StatusDot color={activeDetail.isActive ? 'olive' : 'off'} />{' '}
                <strong className="text-bright">{activeDetail.date}</strong> · {formatDayDetail(activeDetail)}
              </>
            ) : (
              'Hover or focus any day'
            )}
          </div>
          <div className="flex-row gap-2" style={{ alignItems: 'center' }}>
            <span className="font-mono-tech text-dim" style={{ fontSize: '10px' }}>Less</span>
            {[0, 1, 2, 3, 4].map((lvl) => (
              <span key={lvl} className={`heatmap-cell heatmap-legend heatmap-lvl-${lvl}`} aria-hidden="true" />
            ))}
            <span className="font-mono-tech text-dim" style={{ fontSize: '10px' }}>More</span>
          </div>
        </div>
      </PanelFrame>
    </SurfaceCard>
  );
};
