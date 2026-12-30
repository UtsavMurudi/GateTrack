import React, { useEffect, useState } from 'react';
import type { OnThisDayResponse } from '@shared/types';
import { api } from '@/utils/api';
import { formatDateShort } from '@/utils/format';
import { PanelFrame, SurfaceCard } from '../ui';

export const OnThisDayCard: React.FC = () => {
  const [data, setData] = useState<OnThisDayResponse | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    api
      .get<OnThisDayResponse>('/highlights/on-this-day', {
        snapshotKey: 'on-this-day',
        useSnapshotOnOffline: true,
      })
      .then((res) => {
        if (active) setData(res);
      })
      .catch(() => {
        // Leave null cleanly if offline with no snapshot
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  if (loading && !data) return null;
  if (!data) return null;

  const daysUntilFirstEcho = Math.max(0, 30 - data.daysTracked);

  return (
    <SurfaceCard
      title="On This Day"
      titleBadge={
        <span className="badge badge-neutral">
          30 / 90 / 180 / 365D
        </span>
      }
    >
      <PanelFrame>
        <div className="otd-echo-list">
          <span className="font-mono-tech text-muted" style={{ fontSize: '10px', fontWeight: 700, letterSpacing: '0.08em' }}>
            PREP ECHOES
          </span>
          {data.echoes.length === 0 ? (
            <div className="otd-echo-item">
              <span className="font-mono-tech" style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-primary)' }}>
                {daysUntilFirstEcho > 0
                  ? `First echo unlocks in ${daysUntilFirstEcho} day${daysUntilFirstEcho === 1 ? '' : 's'}`
                  : 'No echo within ±2 days of today'}
              </span>
              <span className="font-mono-tech text-secondary" style={{ fontSize: '11px' }}>
                {data.earliestActivityDate
                  ? daysUntilFirstEcho > 0
                    ? `Tracking since ${formatDateShort(data.earliestActivityDate)} (${data.daysTracked}d logged). Keep going — past milestones will echo here automatically.`
                    : `Tracking since ${formatDateShort(data.earliestActivityDate)} (${data.daysTracked}d logged). No revision, PYQ log, or completed lecture matched the 30/90/180/365-day windows today.`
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
                  <span className="font-mono-tech" style={{ fontSize: '11px', fontWeight: 700, letterSpacing: '0.03em', color: 'var(--text-tertiary)' }}>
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
      </PanelFrame>
    </SurfaceCard>
  );
};
