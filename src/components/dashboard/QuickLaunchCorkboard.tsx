import React from 'react';
import type { GateGrindProgressSnapshot, GoalSummary, OverallMasterySummary } from '@shared/types';
import { ArrowRight } from 'lucide-react';

export interface QuickLaunchCorkboardProps {
  goalSummary?: GoalSummary;
  todayPendingCount: number;
  capacityHours: number;
  dueCount: number;
  revisionsTotal: number;
  mastery: OverallMasterySummary;
  gateGrindSnapshot?: GateGrindProgressSnapshot;
  onNavigate: (tab: string) => void;
}

export const QuickLaunchCorkboard: React.FC<QuickLaunchCorkboardProps> = ({
  goalSummary,
  todayPendingCount,
  capacityHours,
  dueCount,
  revisionsTotal,
  mastery,
  gateGrindSnapshot,
  onNavigate,
}) => (
  <section className="corkboard-panel" data-tour="dash-corkboard" aria-label="Quick Sprint Launchers" style={{ padding: '18px' }}>
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
        gap: '16px',
      }}
    >
      <button
        type="button"
        className="note-card note-yellow"
        onClick={() => onNavigate('timetable')}
      >
        <div className="flex-between" style={{ width: '100%' }}>
          <div className="note-title">Today&apos;s Queue</div>
          <ArrowRight size={14} className="nudge-arrow" />
        </div>
        <div
          className="tabular-nums"
          style={{ fontFamily: 'var(--font-mono)', fontSize: '12px', marginTop: '6px' }}
        >
          {goalSummary?.status === 'no_active_subjects'
            ? 'Pick active subjects'
            : `${todayPendingCount} pending · ${capacityHours.toFixed(1)}h cap`}
        </div>
      </button>

      <button
        type="button"
        className="note-card note-sky"
        onClick={() => onNavigate('revision')}
      >
        <div className="flex-between" style={{ width: '100%' }}>
          <div className="note-title">Revision Sprint</div>
          <ArrowRight size={14} className="nudge-arrow" />
        </div>
        <div
          className="tabular-nums"
          style={{ fontFamily: 'var(--font-mono)', fontSize: '12px', marginTop: '6px' }}
        >
          {dueCount} due · {revisionsTotal} tracked
        </div>
      </button>

      <button
        type="button"
        className="note-card note-mint"
        onClick={() => onNavigate('pyq')}
      >
        <div className="flex-between" style={{ width: '100%' }}>
          <div className="note-title">PYQ Grind</div>
          <ArrowRight size={14} className="nudge-arrow" />
        </div>
        <div
          className="tabular-nums"
          style={{ fontFamily: 'var(--font-mono)', fontSize: '12px', marginTop: '6px' }}
        >
          {mastery.pyqSolved}/{mastery.pyqTarget} PYQs · {Math.round(mastery.overallPct)}% mastery
          {gateGrindSnapshot?.aptitude?.topics?.length
            ? ` · ${gateGrindSnapshot.aptitude.topics.length} apt`
            : gateGrindSnapshot?.tests?.length
              ? ` · ${gateGrindSnapshot.tests.length} tests`
              : ''}
        </div>
      </button>
    </div>
  </section>
);
