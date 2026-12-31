import React, { useCallback, useEffect, useState } from 'react';
import type { DailyChallengeRecord, PyqOverview } from '@shared/types';
import { api } from '@/utils/api';
import { ActionButton, InfoTip, PanelFrame, SurfaceCard } from '../ui';
import { Flame, Play, RefreshCw } from 'lucide-react';

export interface DailyChallengePanelProps {
  onLaunchTest: (testId: string) => void;
  onNotify: (message: string, tone?: 'olive' | 'amber' | 'cobalt' | 'red') => void;
}

export const DailyChallengePanel: React.FC<DailyChallengePanelProps> = ({
  onLaunchTest,
  onNotify,
}) => {
  const [daily, setDaily] = useState<DailyChallengeRecord | null>(null);
  const [streak, setStreak] = useState(0);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await api.get<{ daily: DailyChallengeRecord | null; overview?: PyqOverview }>('/pyq/daily');
      setDaily(res.daily);
      if (res.overview) setStreak(res.overview.dailyStreak);
    } catch {
      // ignore when index not built yet
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleStart = async () => {
    setBusy(true);
    try {
      const test = await api.post<{ id: string }>('/pyq/daily/start', {});
      onLaunchTest(test.id);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not start Daily 15.', 'red');
    } finally {
      setBusy(false);
    }
  };

  const handleRegenerate = async () => {
    setBusy(true);
    try {
      const res = await api.post<{ daily: DailyChallengeRecord }>('/pyq/daily/regenerate', {});
      setDaily(res.daily);
      onNotify('Generated a fresh Daily 15-MCQ set.', 'cobalt');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not regenerate Daily 15.', 'red');
    } finally {
      setBusy(false);
    }
  };

  if (!daily) {
    return (
      <SurfaceCard code="DAILY 15 // KEYED MCQ" title="Daily 15-MCQ Challenge" status="amber">
        <span className="font-mono-tech text-dim" style={{ fontSize: '12px' }}>
          Fetch and index GATE Overflow PDFs in Settings → PYQ Library to unlock your Daily 15-MCQ Challenge.
        </span>
      </SurfaceCard>
    );
  }

  const isDone = Boolean(daily.completedAt);

  return (
    <SurfaceCard
      code="DAILY 15 // 5 GA · 6 NOW · 4 DONE"
      title={`Daily 15 MCQ · ${daily.date}`}
      status={isDone ? 'olive' : 'cobalt'}
      headerRight={
        <div className="flex-row gap-2" style={{ alignItems: 'center' }}>
          <span
            className="badge badge-amber tabular-nums"
            style={{ display: 'inline-flex', gap: '4px', alignItems: 'center' }}
          >
            <Flame size={11} /> Streak: {streak}d
            <InfoTip
              align="end"
              label="About Daily 15 streak"
              text="Consecutive days you completed the Daily 15-MCQ Challenge."
            />
          </span>
          <span className="badge badge-neutral tabular-nums">
            {daily.untimed ? 'Untimed' : `${daily.durationMinutes} min`}
          </span>
          <InfoTip
            align="end"
            label="About Daily 15 mix"
            text="Targets 5 General Aptitude, 6 from chapters you are currently studying (NOW), and 4 from completed chapters (DONE)."
          />
        </div>
      }
    >
      <div className="grid-3" style={{ gap: '10px' }}>
        <PanelFrame padding="sm" className="flex-col" style={{ gap: '2px' }}>
          <span className="flex-row gap-1" style={{ alignItems: 'center' }}>
            <span className="section-label-muted" style={{ fontSize: '11px' }}>GENERAL APTITUDE</span>
            <InfoTip label="About General Aptitude pool" text="5 questions pulled from General Aptitude." />
          </span>
          <span className="font-mono-tech text-bright tabular-nums" style={{ fontSize: '18px', fontWeight: 700 }}>
            {daily.gaCount}
          </span>
        </PanelFrame>
        <PanelFrame padding="sm" className="flex-col" style={{ gap: '2px' }}>
          <span className="flex-row gap-1" style={{ alignItems: 'center' }}>
            <span className="section-label-muted" style={{ fontSize: '11px' }}>COMPLETING NOW</span>
            <InfoTip label="About Completing Now pool" text="6 questions from chapters you are currently studying." />
          </span>
          <span className="font-mono-tech text-cobalt tabular-nums" style={{ fontSize: '18px', fontWeight: 700 }}>
            {daily.completingNowCount}
          </span>
        </PanelFrame>
        <PanelFrame padding="sm" className="flex-col" style={{ gap: '2px' }}>
          <span className="flex-row gap-1" style={{ alignItems: 'center' }}>
            <span className="section-label-muted" style={{ fontSize: '11px' }}>COMPLETED</span>
            <InfoTip align="end" label="About Completed pool" text="4 questions from chapters you have already completed." />
          </span>
          <span className="font-mono-tech text-olive tabular-nums" style={{ fontSize: '18px', fontWeight: 700 }}>
            {daily.completedCount}
          </span>
        </PanelFrame>
      </div>

      <div className="flex-between flex-wrap gap-2" style={{ alignItems: 'center' }}>
        <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
          {daily.fallbackUsed && (
            <span className="badge badge-amber" style={{ fontSize: '11px' }}>
              {daily.fallbackReason || 'Rebalanced across pools'}
            </span>
          )}
          {isDone && (
            <span className="badge badge-olive tabular-nums" style={{ fontSize: '11px' }}>
              Score {daily.score}/{daily.maxScore}
              {daily.accuracyPct !== undefined ? ` · ${daily.accuracyPct}%` : ''}
            </span>
          )}
        </div>
        <div className="flex-row gap-2">
          {!isDone && (
            <span className="flex-row gap-1" style={{ alignItems: 'center' }}>
              <ActionButton
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => void handleRegenerate()}
              >
                <RefreshCw size={12} /> Shuffle
              </ActionButton>
              <InfoTip
                align="end"
                label="About Shuffle"
                text="Generate a fresh set of 15 keyed MCQs for today."
              />
            </span>
          )}
          <ActionButton size="sm" variant="primary" status={isDone ? 'olive' : 'cobalt'} disabled={busy} onClick={() => void handleStart()}>
            <Play size={12} />
            {isDone ? 'Review Daily 15' : daily.testId ? 'Resume Daily 15' : 'Start Daily 15'}
          </ActionButton>
        </div>
      </div>
    </SurfaceCard>
  );
};
