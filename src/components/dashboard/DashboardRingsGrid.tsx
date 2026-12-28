import React from 'react';
import type {
  AppBootstrapResponse,
  AppMeta,
  AppSettings,
  DayPlan,
  OverallMasterySummary,
} from '@shared/types';
import { formatMinutes } from '@/utils/format';
import { ActionButton, PanelFrame, ProgressRing, StatusDot, SurfaceCard } from '../ui';
import { ArrowRight } from 'lucide-react';

export interface DashboardRingsGridProps {
  todayPlan: DayPlan | null;
  meta: AppMeta;
  settings: AppSettings;
  dueCount: number;
  effortSummary: AppBootstrapResponse['effortSummary'];
  effortPct: number;
  mastery: OverallMasterySummary;
  featuredSubjects: OverallMasterySummary['subjects'];
  showingActiveSubjects: boolean;
  ringColors: Array<'olive' | 'amber' | 'cobalt' | 'red'>;
  onNavigate: (tab: string) => void;
}

export const DashboardRingsGrid: React.FC<DashboardRingsGridProps> = ({
  todayPlan,
  meta,
  settings,
  dueCount,
  effortSummary,
  effortPct,
  mastery,
  featuredSubjects,
  showingActiveSubjects,
  ringColors,
  onNavigate,
}) => {
  const totalBlocks = todayPlan?.blocks.length ?? 0;
  const completedBlocks = todayPlan
    ? todayPlan.blocks.filter((b) => b.status === 'completed').length
    : 0;
  const doneMinutes = todayPlan
    ? todayPlan.blocks
        .filter((b) => b.status === 'completed')
        .reduce((acc, b) => acc + (b.actualMinutes ?? b.plannedMinutes), 0)
    : 0;
  const plannedMinutes = todayPlan
    ? todayPlan.blocks.reduce((acc, b) => acc + b.plannedMinutes, 0)
    : 0;
  const execPct =
    totalBlocks > 0 ? Math.round((completedBlocks / totalBlocks) * 100) : 0;
  const nextBlock =
    todayPlan?.blocks.find((b) => b.status !== 'completed') ?? null;

  return (
    <div className="bento-grid">
      {/* Today's Execution Dial */}
      <div
        className="col-span-4"
        data-tour="dash-today-ring"
        role="button"
        tabIndex={0}
        aria-label="Open Timetable for Today's Progress"
        onClick={() => onNavigate('timetable')}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onNavigate('timetable');
          }
        }}
        style={{ display: 'flex', flexDirection: 'column', cursor: 'pointer' }}
      >
        <SurfaceCard
          className="interactive-card flex-1"
          code="Today's Progress"
          status={totalBlocks === 0 ? 'off' : completedBlocks === totalBlocks ? 'olive' : 'cobalt'}
          headerRight={
            <span className="flex-row gap-1 font-mono-tech text-cobalt" style={{ fontSize: '11px', fontWeight: 600 }}>
              Details
              <ArrowRight size={12} className="nudge-arrow" />
            </span>
          }
          footer={
            <div className="flex-between" style={{ whiteSpace: 'nowrap', gap: '8px' }}>
              <span className="text-dim" style={{ fontSize: '11px' }}>
                Pace {meta.currentPaceFactor.toFixed(2)}×
              </span>
              <span className="tabular-nums text-muted" style={{ fontSize: '11px', fontWeight: 600 }}>
                {formatMinutes(doneMinutes)} / {formatMinutes(plannedMinutes)}
              </span>
            </div>
          }
        >
          <div className="flex-row gap-3 flex-1" style={{ alignItems: 'stretch' }}>
            <PanelFrame
              padding="sm"
              className="flex-col"
              style={{ alignItems: 'center', justifyContent: 'center', width: '124px', flexShrink: 0 }}
            >
              <ProgressRing
                percent={totalBlocks > 0 ? (completedBlocks / totalBlocks) * 100 : 0}
                valueText={totalBlocks > 0 ? `${completedBlocks}/${totalBlocks}` : '—'}
                subText="BLOCKS"
                size={96}
                color={totalBlocks > 0 && completedBlocks === totalBlocks ? 'olive' : 'cobalt'}
                ariaLabel="Today's completed blocks"
              />
            </PanelFrame>
            <PanelFrame padding="sm" className="flex-1 flex-col" style={{ minWidth: 0, justifyContent: 'center' }}>
              <div className="tabular-nums text-bright" style={{ fontSize: '17px', fontWeight: 700, lineHeight: 1.2 }}>
                {totalBlocks === 0
                  ? 'No blocks yet'
                  : completedBlocks === totalBlocks
                    ? 'All done today'
                    : `${execPct}% complete`}
              </div>
              <div
                className="text-muted"
                style={{
                  fontSize: '12px',
                  marginTop: '4px',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
                title={nextBlock ? `${nextBlock.subjectCode} · ${nextBlock.title}` : undefined}
              >
                {nextBlock
                  ? `Up next: ${nextBlock.subjectCode} · ${nextBlock.title}`
                  : totalBlocks > 0
                    ? 'Ready to close day'
                    : 'Pick active subjects in Timetable'}
              </div>
              <div
                className="flex-row gap-2"
                style={{
                  marginTop: '8px',
                  paddingTop: '8px',
                  borderTop: '1px solid var(--border-subtle)',
                }}
              >
                <StatusDot color={dueCount > 0 ? 'amber' : 'olive'} />
                <span
                  className={`tabular-nums ${dueCount > 0 ? 'text-amber' : 'text-olive'}`}
                  style={{ fontSize: '11.5px', fontWeight: 600 }}
                >
                  {dueCount > 0 ? `${dueCount} revision${dueCount === 1 ? '' : 's'} due` : 'Revisions clear'}
                </span>
              </div>
            </PanelFrame>
          </div>
        </SurfaceCard>
      </div>

      {/* TickTick Effort Ring */}
      <div
        className="col-span-4"
        data-tour="dash-effort-ring"
        role="button"
        tabIndex={0}
        aria-label="Open Effort Telemetry"
        onClick={() => onNavigate('ticktick')}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onNavigate('ticktick');
          }
        }}
        style={{ display: 'flex', flexDirection: 'column', cursor: 'pointer' }}
      >
        <SurfaceCard
          className="interactive-card flex-1"
          code="Focus Effort"
          headerRight={
            <span className="flex-row gap-1 font-mono-tech text-cobalt" style={{ fontSize: '11px', fontWeight: 600 }}>
              Details
              <ArrowRight size={12} className="nudge-arrow" />
            </span>
          }
          footer={
            <div className="flex-between" style={{ whiteSpace: 'nowrap', gap: '8px' }}>
              <span className="text-dim" style={{ fontSize: '11px' }}>TickTick Sync</span>
              <span className="tabular-nums text-muted" style={{ fontSize: '11px', fontWeight: 600 }}>
                {formatMinutes(effortSummary.dailyTotalMinutes)} / {(settings.dailyEffortTargetMinutes / 60).toFixed(1)}h
              </span>
            </div>
          }
        >
          <div className="flex-row gap-3 flex-1" style={{ alignItems: 'stretch' }}>
            <PanelFrame
              padding="sm"
              className="flex-col"
              style={{ alignItems: 'center', justifyContent: 'center', width: '124px', flexShrink: 0, gap: '4px' }}
            >
              <ProgressRing
                percent={effortPct}
                color="cobalt"
                size={96}
                valueText={formatMinutes(effortSummary.dailyTotalMinutes)}
                subText={`/ ${(settings.dailyEffortTargetMinutes / 60).toFixed(1)}h`}
                ariaLabel="Daily focus effort quota"
              />
              <span className="font-mono-tech text-cobalt" style={{ fontSize: '10px', fontWeight: 600, whiteSpace: 'nowrap' }}>
                {effortPct}% QUOTA
              </span>
            </PanelFrame>

            <PanelFrame padding="sm" className="flex-col gap-2 flex-1" style={{ minWidth: 0, justifyContent: 'center' }}>
              <div className="flex-row gap-2" style={{ alignItems: 'center' }}>
                <StatusDot color="olive" />
                <span
                  className="font-mono-tech text-muted"
                  style={{ fontSize: '10px', fontWeight: 600, letterSpacing: '0.06em', textTransform: 'uppercase' }}
                >
                  Stopwatch
                </span>
              </div>
              <div className="tabular-nums text-bright" style={{ fontSize: '17px', fontWeight: 700, lineHeight: 1.2, whiteSpace: 'nowrap' }}>
                {effortSummary.stopwatchMinutes}m
                <span className="text-muted" style={{ fontSize: '11.5px', fontWeight: 500, marginLeft: '5px' }}>
                  today
                </span>
              </div>
              <div
                className="flex-between font-mono-tech tabular-nums text-muted"
                style={{
                  fontSize: '11px',
                  paddingTop: '8px',
                  borderTop: '1px solid var(--border-subtle)',
                  whiteSpace: 'nowrap',
                  gap: '6px',
                }}
              >
                <span>7d: {formatMinutes(effortSummary.weeklyTotalMinutes)}</span>
                <span className="text-cobalt" style={{ fontWeight: 600 }}>{effortPct}%</span>
              </div>
            </PanelFrame>
          </div>
        </SurfaceCard>
      </div>

      {/* Subject Mastery 40/20/40 */}
      <div
        className="col-span-4"
        data-tour="dash-mastery-ring"
        style={{ display: 'flex', flexDirection: 'column' }}
      >
        <SurfaceCard
          className="interactive-card flex-1"
          code={showingActiveSubjects ? 'Subject Mastery · Studying' : 'Subject Mastery'}
          headerRight={
            <button
              type="button"
              className="flex-row gap-1 font-mono-tech text-cobalt"
              style={{
                appearance: 'none',
                border: 0,
                background: 'transparent',
                padding: 0,
                fontSize: '11px',
                fontWeight: 600,
                cursor: 'pointer',
              }}
              onClick={() => onNavigate('curriculum')}
            >
              Details
              <ArrowRight size={12} className="nudge-arrow" />
            </button>
          }
          footer={
            <div className="flex-between" style={{ whiteSpace: 'nowrap', gap: '8px' }}>
              <span className="text-dim" style={{ fontSize: '11px' }}>
                {Math.round(settings.masteryWeights.lectures)}/{Math.round(settings.masteryWeights.dpps)}/{Math.round(settings.masteryWeights.pyqs)}% L·D·P
              </span>
              <span className="tabular-nums text-body" style={{ fontSize: '11px', fontWeight: 600 }}>
                {mastery.dppsDone}/{mastery.dppsTotal} DPPs
              </span>
            </div>
          }
        >
          <PanelFrame padding="sm" className="flex-1 flex-col" style={{ justifyContent: 'center' }}>
            {featuredSubjects.length === 0 ? (
              <div className="ui-empty-state" style={{ padding: '20px 10px' }}>
                <span className="font-mono-tech text-muted" style={{ fontSize: '11px' }}>
                  No subjects synced yet
                </span>
                <ActionButton
                  size="sm"
                  variant="ghost"
                  onClick={(e) => {
                    e.stopPropagation();
                    onNavigate('curriculum');
                  }}
                >
                  Add Subject
                </ActionButton>
              </div>
            ) : (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns:
                    featuredSubjects.length === 1
                      ? '1fr'
                      : featuredSubjects.length === 2
                        ? 'repeat(2, minmax(0, 1fr))'
                        : 'repeat(3, minmax(0, 1fr))',
                  gap: '8px',
                }}
              >
                {featuredSubjects.map((s, idx) => (
                  <div
                    key={s.subjectId}
                    className="flex-col"
                    style={{ alignItems: 'center', gap: '3px' }}
                  >
                    <ProgressRing
                      percent={s.masteryPct}
                      color={s.accent ?? ringColors[idx % ringColors.length]}
                      size={featuredSubjects.length === 1 ? 96 : 74}
                      valueText={`${Math.round(s.masteryPct)}%`}
                      label={`${s.subjectCode} ${Math.round(s.masteryPct)}%`}
                    />
                    {s.pyqAccuracyPct !== undefined && (
                      <span
                        className="font-mono-tech tabular-nums text-muted"
                        style={{ fontSize: '9.5px', fontWeight: 600 }}
                      >
                        acc {Math.round(s.pyqAccuracyPct)}%
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </PanelFrame>
        </SurfaceCard>
      </div>
    </div>
  );
};
