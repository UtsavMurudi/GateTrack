import React, { useCallback, useEffect, useState } from 'react';
import type { OnThisDayResponse } from '@shared/types';
import { api } from '@/utils/api';
import { formatDateShort } from '@/utils/format';
import { ActionButton, PanelFrame, SurfaceCard } from '../ui';
import { ArrowRight, Eye, EyeOff, RefreshCw } from 'lucide-react';

export interface OnThisDayCardProps {
  onNavigate: (tab: string) => void;
}

export const OnThisDayCard: React.FC<OnThisDayCardProps> = ({ onNavigate }) => {
  const [data, setData] = useState<OnThisDayResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [shuffling, setShuffling] = useState(false);
  const [revealed, setRevealed] = useState(false);

  const load = useCallback(async (excludeId?: string) => {
    const query = excludeId ? `?excludeId=${encodeURIComponent(excludeId)}` : '';
    const res = await api.get<OnThisDayResponse>(`/highlights/on-this-day${query}`, {
      snapshotKey: excludeId ? undefined : 'on-this-day',
      useSnapshotOnOffline: !excludeId,
    });
    setData(res);
  }, []);

  useEffect(() => {
    let active = true;
    load()
      .catch(() => {
        // Leave null cleanly if offline with no snapshot
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [load]);

  const handleShuffle = async () => {
    if (!data?.roulette) return;
    setShuffling(true);
    setRevealed(false);
    try {
      await load(data.roulette.id);
    } finally {
      setShuffling(false);
    }
  };

  if (loading && !data) return null;
  if (!data) return null;

  const daysUntilFirstEcho = Math.max(0, 30 - data.daysTracked);

  return (
    <SurfaceCard
      title="On This Day & Recall Roulette"
      titleBadge={
        <span className="badge badge-neutral">
          30 / 90 / 180 / 365D
        </span>
      }
    >
      <PanelFrame>
        <div className="otd-grid">
          <div className="otd-echo-list">
            <span className="font-mono-tech text-muted" style={{ fontSize: '10px', fontWeight: 700, letterSpacing: '0.08em' }}>
              PREP ECHOES
            </span>
            {data.echoes.length === 0 ? (
              <div className="otd-echo-item">
                <span className="font-mono-tech" style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-primary)' }}>
                  First echo unlocks in {daysUntilFirstEcho} day{daysUntilFirstEcho === 1 ? '' : 's'}
                </span>
                <span className="font-mono-tech text-secondary" style={{ fontSize: '11px' }}>
                  {data.earliestActivityDate
                    ? `Tracking since ${formatDateShort(data.earliestActivityDate)} (${data.daysTracked}d logged). Keep going — past milestones will echo here automatically.`
                    : 'Complete a lecture, PYQ batch, or revision to start building your timeline.'}
                </span>
              </div>
            ) : (
              data.echoes.map((echo) => (
                <div
                  key={`${echo.offsetDays}:${echo.date}`}
                  className={`otd-echo-item otd-echo-item--${echo.offsetDays}`}
                >
                  <div className="flex-between gap-2">
                    <span className="font-mono-tech" style={{ fontSize: '10px', fontWeight: 700, letterSpacing: '0.08em', color: 'var(--text-tertiary)' }}>
                      {echo.offsetDays} DAYS AGO · {formatDateShort(echo.date)}
                    </span>
                    {echo.subjectCode && (
                      <span className="badge badge-neutral">{echo.subjectCode}</span>
                    )}
                  </div>
                  <span className="font-mono-tech" style={{ fontSize: '13px', fontWeight: 700, color: 'var(--text-primary)' }}>
                    {echo.headline}
                  </span>
                  <span className="font-mono-tech text-secondary" style={{ fontSize: '11px' }}>
                    Then: {echo.thenSummary} · Now: <strong style={{ color: 'var(--text-primary)' }}>{echo.nowSummary}</strong>
                  </span>
                </div>
              ))
            )}
          </div>

          <div className="otd-roulette">
            <div className="flex-between gap-2">
              <span className="font-mono-tech" style={{ fontSize: '10px', fontWeight: 700, letterSpacing: '0.09em', opacity: 0.85 }}>
                60S RECALL ROULETTE
              </span>
              {data.roulette && (
                <ActionButton
                  size="sm"
                  disabled={shuffling}
                  onClick={() => void handleShuffle()}
                  aria-label="Pick another forgotten topic"
                >
                  <RefreshCw size={11} aria-hidden="true" />
                  Shuffle
                </ActionButton>
              )}
            </div>

            {!data.roulette ? (
              <p className="font-mono-tech" style={{ margin: 0, fontSize: '12px', lineHeight: 1.5 }}>
                No revision chapters or error entries yet. Complete a chapter or log an F/C/S/T trap to unlock quick recall prompts.
              </p>
            ) : (
              <>
                <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
                  <span className="badge badge-amber">{data.roulette.subjectCode}</span>
                  <span className="font-mono-tech" style={{ fontSize: '12px', fontWeight: 700 }}>
                    {data.roulette.title}
                  </span>
                  <span className="font-mono-tech" style={{ fontSize: '11px', opacity: 0.78 }}>
                    ({data.roulette.daysSinceTouched}d untouched)
                  </span>
                </div>

                <p className="font-mono-tech" style={{ margin: 0, fontSize: '12px', lineHeight: 1.55 }}>
                  {data.roulette.prompt}
                </p>

                {revealed && (
                  <div className="otd-reveal-box">
                    <strong>Note / Fix Rule:</strong> {data.roulette.answerReveal}
                  </div>
                )}

                <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
                  <ActionButton
                    size="sm"
                    onClick={() => setRevealed((v) => !v)}
                  >
                    {revealed ? <EyeOff size={12} aria-hidden="true" /> : <Eye size={12} aria-hidden="true" />}
                    {revealed ? 'Hide Note' : 'Reveal Note'}
                  </ActionButton>
                  <ActionButton
                    size="sm"
                    status="cobalt"
                    onClick={() => onNavigate(data.roulette!.targetTab)}
                  >
                    Open
                    <ArrowRight size={12} aria-hidden="true" />
                  </ActionButton>
                </div>
              </>
            )}
          </div>
        </div>
      </PanelFrame>
    </SurfaceCard>
  );
};
