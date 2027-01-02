import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { StatsPosterResponse, StatsPosterScope } from '@shared/types';
import { api } from '@/utils/api';
import { formatMinutes } from '@/utils/format';
import { ActionButton, InfoTip, StatusDot } from '../ui';
import { Printer } from 'lucide-react';

export interface StatsPosterCardProps {
  refreshStamp?: string;
}

const SCOPES: Array<{ id: StatsPosterScope; label: string }> = [
  { id: 'month', label: 'Month' },
  { id: 'year', label: 'Year' },
  { id: 'all', label: 'All Time' },
];

export const StatsPosterCard: React.FC<StatsPosterCardProps> = ({ refreshStamp }) => {
  const [scope, setScope] = useState<StatsPosterScope>('year');
  const [poster, setPoster] = useState<StatsPosterResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const loadSeqRef = useRef(0);

  const loadPoster = useCallback(async (targetScope: StatsPosterScope) => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<StatsPosterResponse>(
        `/highlights/poster?scope=${encodeURIComponent(targetScope)}`,
        { snapshotKey: `poster:${targetScope}`, useSnapshotOnOffline: true },
      );
      if (seq !== loadSeqRef.current) return;
      setPoster(res);
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      setError(err instanceof Error ? err.message : 'Failed to load Stats Poster.');
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadPoster(scope);
  }, [scope, refreshStamp, loadPoster]);

  const maxWeekdayMetric = poster
    ? Math.max(
        1,
        ...poster.byWeekday.map((w) => (poster.totals.minutes > 0 ? w.minutes : w.actions)),
      )
    : 1;
  const usingMinutes = Boolean(poster && poster.totals.minutes > 0);
  const peakWeekdayLabel = poster
    ? [...poster.byWeekday].sort((a, b) =>
        usingMinutes ? b.minutes - a.minutes : b.actions - a.actions,
      )[0]?.label
    : null;

  return (
    <section className="poster-shell" aria-label="Prep stats poster">
      <div className="poster-head">
        <div className="flex-row gap-2" style={{ alignItems: 'center' }}>
          <h3 className="rpt-title-underline" style={{ fontSize: '16px', paddingBottom: '6px' }}>
            Stats Poster · {loading ? 'LOADING…' : (poster?.periodLabel ?? 'LOADING')}
          </h3>
          <InfoTip text="Distilled annual and monthly prep summary — hero totals, top 4 milestones, subject mastery distribution, and weekday rhythm." />
        </div>

        <div className="flex-row gap-2 flex-wrap poster-print-hide" style={{ alignItems: 'center' }}>
          <div className="seg" role="tablist" aria-label="Stats poster timeframe">
            {SCOPES.map((opt) => (
              <button
                key={opt.id}
                type="button"
                role="tab"
                aria-selected={scope === opt.id}
                className="seg-btn"
                onClick={() => setScope(opt.id)}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <ActionButton
            size="sm"
            status="cobalt"
            disabled={loading || Boolean(error) || !poster}
            onClick={() => window.print()}
            aria-label="Print stats poster"
          >
            <Printer size={12} aria-hidden="true" />
            Print
          </ActionButton>
        </div>
      </div>

      {error ? (
        <div className="flex-row gap-2" style={{ alignItems: 'center' }}>
          <StatusDot color="red" />
          <span className="font-mono-tech text-secondary" style={{ fontSize: '12px' }}>
            {error}
          </span>
        </div>
      ) : loading && !poster ? (
        <div className="font-mono-tech text-muted" style={{ fontSize: '12px' }}>
          Building stats poster…
        </div>
      ) : poster ? (
        <>
          <div className="poster-totals">
            <div className="poster-stat-tile">
              <span className="poster-stat-num">{poster.totals.hours}h</span>
              <span className="poster-stat-lbl">Timed Hours</span>
            </div>
            <div className="poster-stat-tile">
              <span className="poster-stat-num">{poster.totals.lectures}</span>
              <span className="poster-stat-lbl">Lectures</span>
            </div>
            <div className="poster-stat-tile">
              <span className="poster-stat-num">{poster.totals.dpps}</span>
              <span className="poster-stat-lbl">DPPs</span>
            </div>
            <div className="poster-stat-tile">
              <span className="poster-stat-num">{poster.totals.pyqs}</span>
              <span className="poster-stat-lbl">PYQs</span>
            </div>
            <div className="poster-stat-tile">
              <span className="poster-stat-num">{poster.totals.mocksCompleted}</span>
              <span className="poster-stat-lbl">Mocks</span>
            </div>
            <div className="poster-stat-tile">
              <span className="poster-stat-num">{poster.totals.longestStreak}d</span>
              <span className="poster-stat-lbl">Best Streak</span>
            </div>
          </div>

          <div className="poster-fav-grid">
            {poster.favorites.map((fav) => (
              <div key={fav.slot} className={`poster-fav poster-fav--${fav.accent}`}>
                <span className="poster-fav-slot">{fav.slot}</span>
                <span className="poster-fav-title" title={fav.title}>
                  {fav.title}
                </span>
                <span className="poster-fav-meta">{fav.meta}</span>
              </div>
            ))}
          </div>

          <div className="poster-charts-grid">
            <div className="flex-col" style={{ gap: '10px' }}>
              <span className="font-mono-tech text-muted" style={{ fontSize: '11px', fontWeight: 700, letterSpacing: '0.08em' }}>
                SUBJECT MASTERY DISTRIBUTION
              </span>
              {poster.bySubject.length === 0 ? (
                <span className="font-mono-tech text-muted" style={{ fontSize: '12px' }}>
                  No subjects loaded yet.
                </span>
              ) : (
                <div className="flex-col" style={{ gap: '8px' }}>
                  {poster.bySubject.map((s, idx) => (
                    <div key={s.subjectId} className="poster-bar-row">
                      <span style={{ fontWeight: 700, color: 'var(--text-primary)' }}>{s.code}</span>
                      <div className="poster-bar-track" title={`${s.name}: ${s.masteryPct}% mastery · ${s.confidenceScore}% conf · ${s.hours}h`}>
                        <div
                          className={`poster-bar-fill ${idx === 0 ? 'poster-bar-fill--top' : ''}`}
                          style={{ width: `${Math.max(2, Math.min(100, s.masteryPct))}%` }}
                        />
                      </div>
                      <span className="tabular-nums" style={{ textAlign: 'right', color: 'var(--text-secondary)' }}>
                        {s.masteryPct}%
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="flex-col" style={{ gap: '10px' }}>
              <span className="font-mono-tech text-muted" style={{ fontSize: '11px', fontWeight: 700, letterSpacing: '0.08em' }}>
                BY WEEKDAY ({usingMinutes ? 'TIMED MINUTES' : 'COMPLETED ACTIONS'})
              </span>
              <div className="poster-weekday-grid" role="img" aria-label="Weekday study distribution bars">
                {poster.byWeekday.map((wk) => {
                  const val = usingMinutes ? wk.minutes : wk.actions;
                  const pct = Math.max(val > 0 ? 8 : 3, Math.round((val / maxWeekdayMetric) * 100));
                  const isPeak = val > 0 && wk.label === peakWeekdayLabel;
                  return (
                    <div
                      key={wk.label}
                      className="poster-wk-col"
                      title={`${wk.label}: ${usingMinutes ? formatMinutes(wk.minutes) : `${wk.actions} actions`}`}
                    >
                      <div className={`poster-wk-bar ${isPeak ? 'is-peak' : ''}`} style={{ height: `${pct}%` }} />
                      <span className="poster-wk-lbl">{wk.label}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
          <div
            className="font-mono-tech text-muted"
            style={{
              marginTop: '14px',
              paddingTop: '10px',
              borderTop: '1px solid var(--border-subtle, rgba(255,255,255,0.08))',
              display: 'flex',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: '8px',
              fontSize: '11px',
              letterSpacing: '0.04em',
            }}
          >
            <span>GateTrack — GATE Command Center</span>
            <span>gatetrack.pages.dev · Free &amp; local-first</span>
          </div>
        </>
      ) : null}
    </section>
  );
};
