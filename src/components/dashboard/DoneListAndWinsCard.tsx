import React from 'react';
import type { DoneListItem, NextWinMilestone } from '@shared/types';
import { SurfaceCard, PanelFrame, StatusDot, ActionButton } from '../ui';
import { ArrowRight, CheckCircle2, Trophy } from 'lucide-react';

export interface DoneListAndWinsCardProps {
  doneList: DoneListItem[];
  nextWins: NextWinMilestone[];
  onNavigate: (tab: string) => void;
}

function kindTone(kind: DoneListItem['kind']): 'olive' | 'amber' | 'cobalt' | 'red' {
  if (kind === 'revision') return 'red';
  if (kind === 'dpp') return 'amber';
  if (kind === 'pyq') return 'cobalt';
  return 'olive';
}

export const DoneListAndWinsCard: React.FC<DoneListAndWinsCardProps> = ({
  doneList,
  nextWins,
  onNavigate,
}) => {
  const totalMinutes = doneList.reduce((sum, item) => sum + (item.minutes ?? 0), 0);

  return (
    <SurfaceCard
      className="col-span-5"
      code="MOMENTUM · NO GUILT"
      title="Done Today & Next Wins"
      status={doneList.length > 0 ? 'olive' : 'cobalt'}
      titleBadge={
        <span className={`badge ${doneList.length > 0 ? 'badge-olive' : 'badge-neutral'}`}>
          {doneList.length} earned{totalMinutes > 0 ? ` · ${totalMinutes}m` : ''}
        </span>
      }
    >
      <PanelFrame padding="sm" className="flex-col gap-3 flex-1">
        <div className="flex-col gap-1">
          <div className="section-label-muted" style={{ fontSize: '9.5px' }}>
            TODAY&apos;S DONE LIST
          </div>
          {doneList.length === 0 ? (
            <div className="ui-list-item" style={{ padding: '10px 12px' }}>
              <div className="flex-row gap-2">
                <CheckCircle2 size={14} className="text-dim" />
                <span className="font-mono-tech text-muted" style={{ fontSize: '11.5px' }}>
                  No wins logged yet today — finish 1 small block to light up the grid.
                </span>
              </div>
            </div>
          ) : (
            <div className="flex-col gap-1" style={{ maxHeight: '148px', overflowY: 'auto' }}>
              {doneList.slice(0, 8).map((item) => (
                <div key={item.id} className="ui-list-item" style={{ padding: '7px 10px' }}>
                  <div className="flex-row gap-2 flex-1" style={{ minWidth: 0 }}>
                    <StatusDot color={kindTone(item.kind)} />
                    <div className="flex-1" style={{ minWidth: 0 }}>
                      <div className="font-mono-tech text-bright" style={{ fontSize: '11.5px', fontWeight: 600 }}>
                        {item.subjectCode ? `${item.subjectCode} · ` : ''}
                        {item.title}
                      </div>
                      {(item.detail || item.minutes) && (
                        <div className="ui-list-item-meta" style={{ fontSize: '10.5px' }}>
                          {[item.detail, item.minutes ? `${item.minutes}m` : null].filter(Boolean).join(' · ')}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="flex-col gap-1" style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: '10px' }}>
          <div className="flex-between">
            <span className="section-label-muted" style={{ fontSize: '9.5px' }}>
              <Trophy size={10} style={{ marginRight: '4px', verticalAlign: '-1px' }} />
              NEXT NEAREST WINS
            </span>
          </div>
          {nextWins.length === 0 ? (
            <div className="font-mono-tech text-dim" style={{ fontSize: '11px', padding: '4px 0' }}>
              Start a lecture or PYQ set to surface your closest finish lines.
            </div>
          ) : (
            nextWins.map((win) => (
              <div key={win.id} className="ui-list-item" style={{ padding: '8px 10px' }}>
                <div className="flex-1" style={{ minWidth: 0 }}>
                  <div className="font-mono-tech text-bright" style={{ fontSize: '11.5px', fontWeight: 600 }}>
                    {win.title}
                  </div>
                  <div className="ui-list-item-meta tabular-nums" style={{ fontSize: '10.5px' }}>
                    {win.remaining} {win.unit} left · {win.pct}% complete
                  </div>
                  <div
                    style={{
                      height: '4px',
                      marginTop: '5px',
                      background: 'var(--control-fill)',
                      borderRadius: '9999px',
                      overflow: 'hidden',
                    }}
                  >
                    <div
                      style={{
                        height: '100%',
                        width: `${Math.max(4, win.pct)}%`,
                        background: 'var(--sky-pop, #60a5fa)',
                      }}
                    />
                  </div>
                </div>
                <ActionButton size="sm" variant="ghost" onClick={() => onNavigate(win.targetTab)}>
                  Go
                  <ArrowRight size={11} />
                </ActionButton>
              </div>
            ))
          )}
        </div>
      </PanelFrame>
    </SurfaceCard>
  );
};
