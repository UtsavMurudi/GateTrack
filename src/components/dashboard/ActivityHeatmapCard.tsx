import React, { useState } from 'react';
import type { ActivityHeatmapDay, FlexStreakSummary } from '@shared/types';
import { SurfaceCard, PanelFrame, StatusDot, ActionButton } from '../ui';
import { Flame, PauseCircle } from 'lucide-react';

export interface ActivityHeatmapCardProps {
  heatmap: ActivityHeatmapDay[];
  streak: FlexStreakSummary;
  onToggleRestDay: (date: string, isRestDay: boolean) => Promise<void>;
  onUpdateTargetDays: (days: number) => Promise<void>;
}

function formatDayDetail(cell: ActivityHeatmapDay): string {
  const parts: string[] = [];
  if (cell.lecturesDone > 0) parts.push(`${cell.lecturesDone} lec`);
  if (cell.dppsDone > 0) parts.push(`${cell.dppsDone} DPP`);
  if (cell.pyqsSolved > 0) parts.push(`${cell.pyqsSolved} PYQ`);
  if (cell.revisionsDone > 0) parts.push(`${cell.revisionsDone} rev`);
  if (cell.blocksDone > 0) parts.push(`${cell.blocksDone} blk`);
  if (cell.ticktickMinutes > 0) parts.push(`${cell.ticktickMinutes}m TT`);
  if (parts.length === 0) {
    return cell.isRestDay ? 'Planned rest day (streak preserved)' : 'No logged activity';
  }
  return parts.join(' · ');
}

export const ActivityHeatmapCard: React.FC<ActivityHeatmapCardProps> = ({
  heatmap,
  streak,
  onToggleRestDay,
  onUpdateTargetDays,
}) => {
  const todayCell = heatmap[heatmap.length - 1] ?? null;
  const [selected, setSelected] = useState<ActivityHeatmapDay | null>(null);
  const activeDetail = selected ?? todayCell;

  // Group flat array into columns of 7 days (16 weeks)
  const weeks: ActivityHeatmapDay[][] = [];
  for (let i = 0; i < heatmap.length; i += 7) {
    weeks.push(heatmap.slice(i, i + 7));
  }

  return (
    <SurfaceCard
      className="col-span-7"
      code="CONSISTENCY · FLEX STREAK"
      title="Study Heatmap & Flex Streak"
      status={streak.goalMetThisWeek ? 'olive' : 'amber'}
      titleBadge={
        <span className={`badge ${streak.goalMetThisWeek ? 'badge-olive' : 'badge-amber'}`}>
          <Flame size={10} />
          {streak.creditedDaysIn7}/{streak.targetDaysPerWeek} this week
        </span>
      }
      headerRight={
        todayCell ? (
          <ActionButton
            size="sm"
            variant={streak.todayIsRestDay ? 'primary' : 'ghost'}
            onClick={() => void onToggleRestDay(todayCell.date, !streak.todayIsRestDay)}
          >
            <PauseCircle size={12} />
            {streak.todayIsRestDay ? 'Rest Day Active' : 'Mark Rest Day'}
          </ActionButton>
        ) : null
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
                  cell.isRestDay && !cell.isActive ? 'heatmap-rest' : '',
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

        <div className="flex-between flex-wrap gap-2 font-mono-tech tabular-nums" style={{ fontSize: '11px' }}>
          <div className="flex-row gap-3 flex-wrap" style={{ alignItems: 'center' }}>
            <span className="flex-row gap-1" style={{ alignItems: 'center' }}>
              <StatusDot color={streak.goalMetThisWeek ? 'olive' : 'amber'} />
              <strong className="text-bright">{streak.consecutiveWeeks}</strong> wk flex streak
            </span>
            <span className="text-muted">
              {streak.activeDaysIn7} active + {streak.plannedRestDaysIn7} rest (last 7d)
            </span>
            <span className="text-dim">{streak.totalActiveDays} active days (16w)</span>
          </div>
          <label className="flex-row gap-1" style={{ alignItems: 'center', cursor: 'pointer' }}>
            <span className="text-dim" style={{ fontSize: '10.5px' }}>Goal:</span>
            <select
              className="field-select"
              aria-label="Weekly flex streak target days"
              style={{ height: '26px', padding: '0 8px', fontSize: '11px', width: 'auto' }}
              value={streak.targetDaysPerWeek}
              onChange={(e) => void onUpdateTargetDays(Number(e.target.value))}
            >
              {[3, 4, 5, 6, 7].map((n) => (
                <option key={n} value={n}>
                  {n} of 7 days
                </option>
              ))}
            </select>
          </label>
        </div>
      </PanelFrame>
    </SurfaceCard>
  );
};
