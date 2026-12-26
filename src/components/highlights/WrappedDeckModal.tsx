import React, { useCallback, useEffect, useState } from 'react';
import type { WrappedPeriod, WrappedSummary } from '@shared/types';
import { api } from '@/utils/api';
import { formatMinutes } from '@/utils/format';
import { useDialogFocus } from '@/hooks/useDialogFocus';
import { ActionButton, FieldSelect } from '../ui';
import { ChevronLeft, ChevronRight, Download, X } from 'lucide-react';

export interface WrappedDeckModalProps {
  open: boolean;
  onClose: () => void;
  onNotify: (message: string, tone?: 'olive' | 'amber' | 'cobalt' | 'red') => void;
}

const TOTAL_SLIDES = 5;

const PERIOD_OPTIONS: Array<{ id: WrappedPeriod; label: string }> = [
  { id: 'month', label: 'Month' },
  { id: 'quarter', label: 'Quarter' },
  { id: 'year', label: 'Year' },
];

function exportWrappedPng(data: WrappedSummary): void {
  const w = 1080;
  const h = 600;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // Brushed gunmetal diagonal gradient matching .gt-share
  const grad = ctx.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, '#1f2f3b');
  grad.addColorStop(0.28, '#3b4853');
  grad.addColorStop(0.55, '#62747f');
  grad.addColorStop(0.82, '#2c3d4a');
  grad.addColorStop(1, '#111920');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = '#8a9db4';
  ctx.lineWidth = 3;
  ctx.strokeRect(28, 28, w - 56, h - 56);

  ctx.fillStyle = '#ffe066';
  ctx.font = 'bold 22px monospace';
  ctx.fillText(`GATE WRAPPED · ${data.periodLabel}`, 64, 92);

  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 54px monospace';
  ctx.fillText(data.persona.title, 64, 174);

  ctx.fillStyle = '#d4e2ef';
  ctx.font = '24px monospace';
  ctx.fillText(data.persona.statLine.slice(0, 56), 64, 224);

  const stats = [
    { label: 'TIMED', value: formatMinutes(data.totalMinutes) },
    { label: 'PYQS', value: String(data.totalPyqs) },
    { label: 'LECTURES', value: String(data.totalLectures) },
    { label: 'STREAK', value: `${data.bestStreakDays}d` },
  ];
  stats.forEach((st, idx) => {
    const x = 64 + idx * 242;
    ctx.fillStyle = 'rgba(9, 9, 9, 0.55)';
    ctx.fillRect(x, 290, 218, 134);
    ctx.strokeStyle = '#536477';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x, 290, 218, 134);

    ctx.fillStyle = '#ffe066';
    ctx.font = 'bold 42px monospace';
    ctx.fillText(st.value, x + 20, 360);

    ctx.fillStyle = '#a3a3a3';
    ctx.font = 'bold 16px monospace';
    ctx.fillText(st.label, x + 20, 398);
  });

  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 22px monospace';
  ctx.fillText(
    data.topSubject
      ? `TOP SUBJECT: ${data.topSubject.name.toUpperCase()} (${data.topSubject.sharePct}%)`
      : 'GATE 2028 COMMAND CENTER',
    64,
    498,
  );

  ctx.fillStyle = '#a3a3a3';
  ctx.font = '18px monospace';
  ctx.fillText('LOCAL-FIRST · ZERO TELEMETRY · GATETRACK', 64, 536);

  const url = canvas.toDataURL('image/png');
  const link = document.createElement('a');
  link.download = `gate-wrapped-${data.periodKey}.png`;
  link.href = url;
  link.click();
}

export const WrappedDeckModal: React.FC<WrappedDeckModalProps> = ({
  open,
  onClose,
  onNotify,
}) => {
  const [period, setPeriod] = useState<WrappedPeriod>('month');
  const [periodKey, setPeriodKey] = useState<string>('');
  const [slideIdx, setSlideIdx] = useState(0);
  const [data, setData] = useState<WrappedSummary | null>(null);
  const [loading, setLoading] = useState(false);

  const dialogRef = useDialogFocus(open, onClose);

  const loadWrapped = useCallback(async (targetPeriod: WrappedPeriod, targetKey?: string) => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ period: targetPeriod });
      if (targetKey) qs.set('key', targetKey);
      const res = await api.get<WrappedSummary>(`/highlights/wrapped?${qs.toString()}`);
      setData(res);
      setPeriodKey(res.periodKey);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load GATE Wrapped.', 'red');
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    if (!open) return;
    setSlideIdx(0);
    void loadWrapped(period);
  }, [open, period, loadWrapped]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') setSlideIdx((i) => Math.min(TOTAL_SLIDES - 1, i + 1));
      else if (e.key === 'ArrowLeft') setSlideIdx((i) => Math.max(0, i - 1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!open) return null;

  const renderSlide = () => {
    if (loading && !data) {
      return (
        <div className="wrap-slide wrap-slide--ice">
          <span className="wrap-eyebrow">GENERATING DECK</span>
          <p className="wrap-body">Aggregating your local study timeline…</p>
        </div>
      );
    }
    if (!data) return null;

    if (slideIdx === 0) {
      return (
        <div className="wrap-slide wrap-slide--yellow">
          <span className="wrap-eyebrow">PERSONA · {data.periodLabel}</span>
          <h2 className="wrap-hero">{data.persona.title}</h2>
          <div className="flex-col" style={{ gap: '8px' }}>
            <p className="wrap-body">{data.persona.subtitle}</p>
            <span className="font-mono-tech" style={{ fontSize: '12px', fontWeight: 700 }}>
              {data.persona.statLine}
            </span>
          </div>
        </div>
      );
    }

    if (slideIdx === 1) {
      const top = data.topSubject;
      return (
        <div className="wrap-slide wrap-slide--steel">
          <span className="wrap-eyebrow">TOP SUBJECT · {data.periodLabel}</span>
          {top ? (
            <>
              <div className="flex-col" style={{ gap: '6px' }}>
                <h2 className="wrap-hero">{top.name.toUpperCase()}</h2>
                <span className="wrap-stat-big">{top.sharePct}% share</span>
              </div>
              <div className="wrap-kv-row">
                <div className="wrap-kv">
                  <span className="wrap-kv-num">{formatMinutes(top.minutes)}</span>
                  <span className="wrap-kv-lbl">Time</span>
                </div>
                <div className="wrap-kv">
                  <span className="wrap-kv-num">{top.lecturesDone}</span>
                  <span className="wrap-kv-lbl">Lectures</span>
                </div>
                <div className="wrap-kv">
                  <span className="wrap-kv-num">{top.pyqsSolved}</span>
                  <span className="wrap-kv-lbl">PYQs</span>
                </div>
              </div>
            </>
          ) : (
            <p className="wrap-body">No subject activity logged yet in {data.periodLabel}.</p>
          )}
        </div>
      );
    }

    if (slideIdx === 2) {
      const cb = data.comebackChapter;
      return (
        <div className="wrap-slide wrap-slide--emerald">
          <span className="wrap-eyebrow">BIGGEST COMEBACK CHAPTER</span>
          {cb ? (
            <>
              <div className="flex-col" style={{ gap: '8px' }}>
                <h2 className="wrap-hero">{cb.chapterTitle.toUpperCase()}</h2>
                <span className="wrap-stat-big">
                  {cb.prevStabilityDays}d → {cb.currentStabilityDays}d
                </span>
              </div>
              <p className="wrap-body">
                {cb.subjectCode} · {cb.revisionsCount} review{cb.revisionsCount === 1 ? '' : 's'} pushed your FSRS memory stability higher.
              </p>
            </>
          ) : (
            <>
              <h2 className="wrap-hero">BUILD YOUR BASELINE</h2>
              <p className="wrap-body">
                Complete spaced-repetition reviews to track which chapter climbs fastest in memory stability.
              </p>
            </>
          )}
        </div>
      );
    }

    if (slideIdx === 3) {
      const trap = data.signatureTrap;
      return (
        <div className="wrap-slide wrap-slide--ice">
          <span className="wrap-eyebrow">SIGNATURE NEMESIS TRAP</span>
          {trap ? (
            <>
              <div className="flex-col" style={{ gap: '8px' }}>
                <h2 className="wrap-hero">
                  [{trap.bucket}] {trap.label.toUpperCase()}
                </h2>
                <span className="wrap-stat-big">
                  {trap.count} logged · {trap.resolvedCount} fixed
                </span>
              </div>
              <p className="wrap-body">
                {trap.topFixRule
                  ? `Top fix rule: "${trap.topFixRule}"`
                  : 'Add a pre-submit fix rule inside the Error Notebook to neutralize this trap.'}
              </p>
            </>
          ) : (
            <>
              <h2 className="wrap-hero">CLEAN SHEET</h2>
              <p className="wrap-body">
                No F/C/S/T mistakes logged yet. Track exam traps in Analysis Workbench to surface your #1 leak.
              </p>
            </>
          )}
        </div>
      );
    }

    return (
      <div className="wrap-slide wrap-slide--metal">
        <span className="wrap-eyebrow">GATE WRAPPED · {data.periodLabel}</span>
        <div className="flex-col" style={{ gap: '6px' }}>
          <h2 className="wrap-hero">{data.persona.title}</h2>
          <p className="wrap-body">{data.shareLine}</p>
        </div>
        <div className="wrap-kv-row">
          <div className="wrap-kv">
            <span className="wrap-kv-num">{formatMinutes(data.totalMinutes)}</span>
            <span className="wrap-kv-lbl">Timed</span>
          </div>
          <div className="wrap-kv">
            <span className="wrap-kv-num">{data.totalPyqs}</span>
            <span className="wrap-kv-lbl">PYQs</span>
          </div>
          <div className="wrap-kv">
            <span className="wrap-kv-num">{data.bestStreakDays}d</span>
            <span className="wrap-kv-lbl">Best Streak</span>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div
      className="wrap-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="GATE Wrapped summary deck"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="wrap-shell" ref={dialogRef} tabIndex={-1}>
        <div className="flex-between gap-2 flex-wrap">
          <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
            <div className="seg" role="tablist" aria-label="Wrapped period">
              {PERIOD_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  role="tab"
                  aria-selected={period === opt.id}
                  className="seg-btn"
                  onClick={() => {
                    setPeriod(opt.id);
                    setSlideIdx(0);
                  }}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            {data && data.availableKeys.length > 1 && (
              <div style={{ width: '158px' }}>
                <FieldSelect
                  aria-label="Select wrapped period key"
                  value={periodKey}
                  onChange={(e) => {
                    setPeriodKey(e.target.value);
                    void loadWrapped(period, e.target.value);
                  }}
                >
                  {data.availableKeys.map((k) => (
                    <option key={k.key} value={k.key}>
                      {k.label}
                    </option>
                  ))}
                </FieldSelect>
              </div>
            )}
          </div>
          <ActionButton size="sm" onClick={onClose} aria-label="Close GATE Wrapped">
            <X size={13} aria-hidden="true" />
            Close
          </ActionButton>
        </div>

        <div className="wrap-progress-row" role="tablist" aria-label="Wrapped slides">
          {Array.from({ length: TOTAL_SLIDES }).map((_, idx) => (
            <button
              key={idx}
              type="button"
              role="tab"
              aria-selected={slideIdx === idx}
              aria-label={`Slide ${idx + 1} of ${TOTAL_SLIDES}`}
              className={`wrap-progress-seg ${idx < slideIdx ? 'is-done' : ''} ${idx === slideIdx ? 'is-active' : ''}`}
              onClick={() => setSlideIdx(idx)}
            />
          ))}
        </div>

        {renderSlide()}

        <div className="wrap-controls">
          <ActionButton
            size="sm"
            disabled={slideIdx === 0}
            onClick={() => setSlideIdx((i) => Math.max(0, i - 1))}
          >
            <ChevronLeft size={13} aria-hidden="true" />
            Prev
          </ActionButton>

          <span className="font-mono-tech text-muted" style={{ fontSize: '11px' }}>
            {slideIdx + 1} / {TOTAL_SLIDES}
          </span>

          {slideIdx === TOTAL_SLIDES - 1 && data ? (
            <button
              type="button"
              className="wrap-btn-pop"
              onClick={() => {
                exportWrappedPng(data);
                onNotify('Saved GATE Wrapped PNG card.', 'olive');
              }}
            >
              <Download size={13} aria-hidden="true" />
              Save PNG
            </button>
          ) : (
            <button
              type="button"
              className="wrap-btn-pop"
              onClick={() => setSlideIdx((i) => Math.min(TOTAL_SLIDES - 1, i + 1))}
            >
              Next
              <ChevronRight size={13} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
