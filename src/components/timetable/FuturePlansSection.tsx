import React from 'react';
import type { DayPlan, EnrichedRevisionRow, ScheduledBlock } from '@shared/types';
import {
  blockBadgeClass as blockBadge,
  confidenceBadgeMeta,
  confidenceLabel,
  resolveBlockConfidence,
  resolveBlockRevision,
} from '@/utils/format';
import { ActionButton, PanelFrame, StatusDot, SurfaceCard } from '../ui';
import { formatBlockDetailTime, formatBlockPrimaryTime, formatDayHeading } from './TodayPlanCard';
import { ChevronDown, Lock, Play, Plus, Unlock, X } from 'lucide-react';

export interface FuturePlansSectionProps {
  today: string;
  futurePlans: DayPlan[];
  futureDaysRange: 3 | 7 | 14;
  collapsedFutureDates: Set<string>;
  expandedBlockIds: Set<string>;
  revisions: EnrichedRevisionRow[];
  onSetFutureDaysRange: (days: 3 | 7 | 14) => void;
  onOpenAddModal: (date: string) => void;
  onToggleFutureDayCollapse: (date: string) => void;
  onToggleExpanded: (id: string) => void;
  onSetFocusTarget: (target: { date: string; blockId: string }) => void;
  onToggleLock: (date: string, block: ScheduledBlock) => Promise<void>;
  onRemoveBlock: (date: string, block: ScheduledBlock) => void;
}

export const FuturePlansSection: React.FC<FuturePlansSectionProps> = ({
  today,
  futurePlans,
  futureDaysRange,
  collapsedFutureDates,
  expandedBlockIds,
  revisions,
  onSetFutureDaysRange,
  onOpenAddModal,
  onToggleFutureDayCollapse,
  onToggleExpanded,
  onSetFocusTarget,
  onToggleLock,
  onRemoveBlock,
}) => (
  <>
    <div className="flex-between flex-wrap gap-2" data-tour="tt-future-section">
      <div className="section-label">UPCOMING DAYS ({Math.min(futureDaysRange, futurePlans.length)})</div>
      <div className="seg" role="tablist" aria-label="Upcoming days range">
        {([3, 7, 14] as const).map((days) => (
          <button
            key={days}
            type="button"
            role="tab"
            className="seg-btn"
            aria-selected={futureDaysRange === days}
            onClick={() => onSetFutureDaysRange(days)}
          >
            Next {days}d
          </button>
        ))}
      </div>
    </div>

    <div className="grid-2" style={{ gap: '14px' }}>
      {futurePlans.slice(0, futureDaysRange).map((day) => {
        const loadPct =
          day.capacityMinutes > 0
            ? Math.min(100, Math.round((day.adjustedMinutes / day.capacityMinutes) * 100))
            : 0;
        const isCollapsed = collapsedFutureDates.has(day.date);
        return (
          <SurfaceCard
            key={day.date}
            code="UPCOMING DAYS"
            title={formatDayHeading(day.date, today)}
            status={day.blocks.length > 0 ? 'amber' : 'off'}
            headerRight={
              <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
                <ActionButton
                  variant="ghost"
                  size="sm"
                  onClick={() => onOpenAddModal(day.date)}
                  title={`Add item to ${day.date}`}
                >
                  <Plus size={11} />
                  Add
                </ActionButton>
                <span className="font-mono-tech text-muted" style={{ fontSize: '11px' }}>
                  {day.adjustedMinutes}m / {day.capacityMinutes}m ({loadPct}%)
                </span>
                <button
                  type="button"
                  className="btn-expand hit-expand"
                  aria-expanded={!isCollapsed}
                  aria-label={isCollapsed ? `Expand ${day.date}` : `Collapse ${day.date}`}
                  onClick={() => onToggleFutureDayCollapse(day.date)}
                >
                  <ChevronDown size={12} className="expand-chevron" />
                </button>
              </div>
            }
          >
            <div className="ui-meter-bar">
              <div
                className={`ui-meter-fill ${loadPct > 92 ? 'ui-meter-fill-amber' : ''}`}
                style={{ transform: `scaleX(${loadPct / 100})` }}
              />
            </div>
            {!isCollapsed && (
              <PanelFrame padding="sm" className="flex-col gap-2">
                {day.blocks.length === 0 ? (
                  <span className="font-mono-tech text-dim" style={{ fontSize: '11px', padding: '6px' }}>
                    Buffer / open day
                  </span>
                ) : (
                  day.blocks.map((block) => {
                    const isExpanded = expandedBlockIds.has(block.id);
                    const linkedRev = resolveBlockRevision(block, revisions);
                    const loggedConf = resolveBlockConfidence(block, day.date, linkedRev);
                    const confMeta = loggedConf ? confidenceBadgeMeta(loggedConf) : null;
                    return (
                      <div
                        key={block.id}
                        className={`ui-list-item flex-col tt-block-${block.type} ${block.status === 'completed' ? 'ui-list-item-done' : ''}`}
                        style={{ padding: '8px 10px', alignItems: 'stretch', gap: '6px' }}
                      >
                        <div className="flex-between gap-2 flex-wrap" style={{ width: '100%' }}>
                          <div className="flex-1" style={{ minWidth: '160px' }}>
                            <div className="ui-list-item-title" style={{ fontSize: '12px' }}>
                              {block.subjectCode} · {block.title}
                            </div>
                            <div className="ui-list-item-meta tabular-nums flex-row gap-1 flex-wrap" style={{ alignItems: 'center' }}>
                              <span>{formatBlockPrimaryTime(block)}</span>
                              <span className={blockBadge(block.type)} style={{ fontSize: '9px', padding: '0 6px' }}>
                                {block.type.toUpperCase()}
                              </span>
                            </div>
                          </div>
                          <div className="flex-row gap-1 flex-wrap">
                            {block.type === 'revision' && block.status === 'completed' && confMeta && (
                              <span className={confMeta.cls} title={`Recall confidence: ${confMeta.label}`}>
                                <StatusDot color={confMeta.led} />
                                {confMeta.label}
                              </span>
                            )}
                            <button
                              type="button"
                              className="btn-expand hit-expand"
                              aria-expanded={isExpanded}
                              onClick={() => onToggleExpanded(block.id)}
                            >
                              {isExpanded ? 'Hide' : 'Details'}
                              <ChevronDown size={11} className="expand-chevron" />
                            </button>
                            <button
                              type="button"
                              className="btn-rect hit-expand"
                              onClick={() => onSetFocusTarget({ date: day.date, blockId: block.id })}
                              style={{ padding: '3px 7px', fontSize: '11px', display: 'inline-flex', alignItems: 'center', gap: '3px' }}
                            >
                              <Play size={9} />
                              Focus
                            </button>
                            <ActionButton
                              variant="ghost"
                              size="sm"
                              active={block.locked}
                              disabled={Boolean(day.closed)}
                              className="hit-expand"
                              onClick={() => void onToggleLock(day.date, block)}
                              title={day.closed ? 'Day is closed' : block.locked ? 'Unlock block' : 'Lock block'}
                              aria-label={block.locked ? 'Unlock block' : 'Lock block'}
                            >
                              {block.locked ? <Lock size={11} /> : <Unlock size={11} />}
                            </ActionButton>
                            {block.status !== 'completed' && !day.closed && (
                              <ActionButton
                                variant="ghost"
                                size="sm"
                                className="hit-expand"
                                onClick={() => onRemoveBlock(day.date, block)}
                                title="Remove from this day"
                                aria-label={`Remove ${block.title}`}
                              >
                                <X size={11} />
                              </ActionButton>
                            )}
                          </div>
                        </div>
                        {isExpanded && (
                          <div
                            className="font-mono-tech tabular-nums text-muted"
                            style={{
                              fontSize: '11px',
                              paddingTop: '6px',
                              borderTop: '1px solid var(--border-subtle)',
                            }}
                          >
                            {formatBlockDetailTime(block)}
                            {block.meta ? ` · ${block.meta}` : ''}
                            {block.type === 'revision' && block.status === 'completed' && loggedConf
                              ? ` · Confidence: ${confidenceLabel(loggedConf)}`
                              : ''}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </PanelFrame>
            )}
          </SurfaceCard>
        );
      })}
    </div>
  </>
);
