import React from 'react';
import type { PaceHistoryEntry } from '@shared/types';
import { InfoTip, PanelFrame, Sparkline, SurfaceCard } from '../ui';

export interface ClosedDaysLogProps {
  today: string;
  paceHistory: PaceHistoryEntry[];
}

export const ClosedDaysLog: React.FC<ClosedDaysLogProps> = ({ today, paceHistory }) => {
  if (paceHistory.length === 0) return null;

  return (
    <div id="closed-days-log" data-tour="tt-closed-log" style={{ scrollMarginTop: '72px' }}>
      <SurfaceCard code="PACE HISTORY" title="Closed Days Log" status="olive">
        {paceHistory.length >= 2 && (
          <PanelFrame padding="sm" className="flex-col gap-1">
            <div className="flex-between font-mono-tech" style={{ fontSize: '11px' }}>
              <span className="text-muted">EWMA Pace Trend</span>
              <span className="text-amber">Target 1.00×</span>
            </div>
            <Sparkline
              variant="line"
              height={52}
              color="var(--status-warning)"
              referenceValue={1}
              ariaLabel="EWMA pace trend over recent closed days"
              data={[...paceHistory].slice(-14).map((e) => ({
                label: e.date,
                value: e.ewmaAfter,
                detail: `${e.date}: ${e.ewmaAfter.toFixed(2)}× (daily ${e.dailyFactor.toFixed(2)}×)`,
              }))}
            />
          </PanelFrame>
        )}
        <PanelFrame padding="sm">
          <div className="ui-table-wrap">
            <table className="ui-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Planned</th>
                  <th>Actual</th>
                  <th>Daily Factor</th>
                  <th>
                    <span className="flex-row gap-1" style={{ display: 'inline-flex' }}>
                      EWMA After
                      <InfoTip
                        label="About EWMA After"
                        align="end"
                        placement="below"
                        text="Updated smoothed pace factor after closing this day: α × Daily Factor + (1 − α) × Previous EWMA (clamped 0.40×–2.50×)."
                      />
                    </span>
                  </th>
                  <th>Completed</th>
                  <th>Rolled</th>
                </tr>
              </thead>
              <tbody>
                {[...paceHistory].reverse().slice(0, 10).map((entry) => {
                  const isTodayRow = entry.date === today;
                  return (
                    <tr key={entry.date} className={isTodayRow ? 'row-focus-active' : undefined}>
                      <td className="font-mono-tech text-bright">
                        <span className="flex-row gap-2" style={{ alignItems: 'center' }}>
                          {entry.date}
                          {isTodayRow && <span className="badge badge-olive">Today</span>}
                        </span>
                      </td>
                      <td className="font-mono-tech">{entry.plannedMinutes}m</td>
                      <td className="font-mono-tech">{entry.actualMinutes}m</td>
                      <td className="font-mono-tech text-cobalt">{entry.dailyFactor.toFixed(2)}×</td>
                      <td className="font-mono-tech text-amber">{entry.ewmaAfter.toFixed(2)}×</td>
                      <td className="font-mono-tech text-olive">{entry.completedBlocks}</td>
                      <td className="font-mono-tech">{entry.rolledOverBlocks}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </PanelFrame>
      </SurfaceCard>
    </div>
  );
};
