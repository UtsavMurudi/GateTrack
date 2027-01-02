import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { WrappedPeriod, WrappedSummary } from '@shared/types';
import { api } from '@/utils/api';
import { formatMinutes } from '@/utils/format';
import { useDialogFocus } from '@/hooks/useDialogFocus';
import { ActionButton, FieldSelect } from '../ui';
import { ChevronLeft, ChevronRight, Download, Share2, X } from 'lucide-react';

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

function useCountUp(target: number, resetKey: string, durationMs = 360): number {
  const [val, setVal] = useState(target);
  useEffect(() => {
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced || target === 0) {
      setVal(target);
      return;
    }
    let raf = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / durationMs);
      const eased = 1 - Math.pow(1 - t, 3);
      setVal(Math.round(target * eased));
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, resetKey, durationMs]);
  return val;
}

function truncateCanvasText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const sliced = text.slice(0, maxChars - 1);
  const lastSpace = sliced.lastIndexOf(' ');
  const trimmed = lastSpace > maxChars * 0.6 ? sliced.slice(0, lastSpace) : sliced;
  return `${trimmed.trimEnd()}…`;
}

function renderWrappedCanvas(data: WrappedSummary): HTMLCanvasElement | null {
  const w = 1080;
  const h = 600;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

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
  ctx.fillText(truncateCanvasText(data.persona.statLine, 56), 64, 224, w - 128);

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
    ctx.fillText(st.value, x + 20, 360, 178);

    ctx.fillStyle = '#a3a3a3';
    ctx.font = 'bold 16px monospace';
    ctx.fillText(st.label, x + 20, 398);
  });

  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 22px monospace';
  ctx.fillText(
    data.topSubject
      ? `TOP SUBJECT: ${data.topSubject.name.toUpperCase()} (${data.topSubject.sharePct}%)`
      : 'GATE COMMAND CENTER',
    64,
    498,
    w - 128,
  );

  ctx.fillStyle = '#a3a3a3';
  ctx.font = '18px monospace';
  ctx.fillText('gatetrack.pages.dev · Free & local-first · Zero login', 64, 536);

  return canvas;
}

function exportWrappedPng(data: WrappedSummary): boolean {
  const canvas = renderWrappedCanvas(data);
  if (!canvas) return false;
  const url = canvas.toDataURL('image/png');
  const link = document.createElement('a');
  link.download = `gate-wrapped-${data.periodKey}.png`;
  link.href = url;
  link.click();
  return true;
}

async function shareOrCopyWrappedPng(data: WrappedSummary): Promise<'shared' | 'copied' | 'failed'> {
  const canvas = renderWrappedCanvas(data);
  if (!canvas) return 'failed';
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) return 'failed';

  const filename = `gate-wrapped-${data.periodKey}.png`;
  const shareText = `My ${data.periodLabel} GATE Wrapped (${data.persona.title}) — tracked free with GateTrack: https://gatetrack.pages.dev/`;

  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      const file = new File([blob], filename, { type: 'image/png' });
      if (!navigator.canShare || navigator.canShare({ files: [file] })) {
        await navigator.share({ title: 'GATE Wrapped · GateTrack', text: shareText, files: [file] });
        return 'shared';
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return 'shared';
    }
  }

  if (
    typeof navigator !== 'undefined' &&
    navigator.clipboard &&
    typeof ClipboardItem !== 'undefined' &&
    typeof navigator.clipboard.write === 'function'
  ) {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      return 'copied';
    } catch {
      return 'failed';
    }
  }

  return 'failed';
}

export const WrappedDeckModal: React.FC<WrappedDeckModalProps> = ({
  open,
  onClose,
  onNotify,
}) => {
  const [period, setPeriod] = useState<WrappedPeriod>('month');
  const [periodKey, setPeriodKey] = useState<string>('');
  const [slideIdx, setSlideIdx] = useState(0);
  const [dir, setDir] = useState<'next' | 'prev'>('next');
  const [data, setData] = useState<WrappedSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const loadSeqRef = useRef(0);

  const dialogRef = useDialogFocus(open, onClose);
  const slideKey = `${period}:${periodKey}:${slideIdx}`;
  const animPyqs = useCountUp(data?.totalPyqs ?? 0, slideKey);
  const animMinutes = useCountUp(data?.totalMinutes ?? 0, slideKey);
  const animStreak = useCountUp(data?.bestStreakDays ?? 0, slideKey);
  const animSharePct = useCountUp(data?.topSubject?.sharePct ?? 0, slideKey);
  const animCoveragePct = useCountUp(data?.studyRhythm?.coveragePct ?? 0, slideKey);

  const goSlide = useCallback((nextIdx: number) => {
    setSlideIdx((prev) => {
      const clamped = Math.max(0, Math.min(TOTAL_SLIDES - 1, nextIdx));
      setDir(clamped >= prev ? 'next' : 'prev');
      return clamped;
    });
  }, []);

  const loadWrapped = useCallback(async (targetPeriod: WrappedPeriod, targetKey?: string) => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setLoadError(null);
    try {
      const qs = new URLSearchParams({ period: targetPeriod });
      if (targetKey) qs.set('key', targetKey);
      const res = await api.get<WrappedSummary>(`/highlights/wrapped?${qs.toString()}`);
      if (seq !== loadSeqRef.current) return;
      setData(res);
      setPeriodKey(res.periodKey);
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      const message = err instanceof Error ? err.message : 'Failed to load GATE Wrapped.';
      setData(null);
      setLoadError(message);
      onNotify(message, 'red');
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, [onNotify]);

  useEffect(() => {
    if (!open) {
      loadSeqRef.current += 1;
      setPeriodKey('');
      setData(null);
      setLoadError(null);
      return;
    }
    setSlideIdx(0);
    setDir('next');
    void loadWrapped(period);
  }, [open, period, loadWrapped]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (
        e.target instanceof Element &&
        e.target.closest('input, textarea, select, [contenteditable="true"]')
      ) {
        return;
      }
      if (e.key === 'ArrowRight') goSlide(slideIdx + 1);
      else if (e.key === 'ArrowLeft') goSlide(slideIdx - 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, slideIdx, goSlide]);

  if (!open) return null;

  const isSelectionMismatch =
    !data || data.period !== period || (periodKey !== '' && data.periodKey !== periodKey);
  const exportDisabled = loading || isSelectionMismatch;

  const slideAnimClass = dir === 'prev' ? 'is-enter-prev' : 'is-enter-next';

  const renderMiniBreakdown = (summary: WrappedSummary) => {
    const rows = summary.miniBreakdown ?? [];
    if (rows.length === 0) return null;
    const useMin = rows.some((r) => r.minutes > 0);
    const maxVal = Math.max(1, ...rows.map((r) => (useMin ? r.minutes : r.activeDays)));
    return (
      <div className="wrap-mini-bars" role="img" aria-label={`${summary.period} activity breakdown`}>
        {rows.map((bar) => {
          const val = useMin ? bar.minutes : bar.activeDays;
          const pct = val > 0 ? Math.max(12, Math.round((val / maxVal) * 100)) : 4;
          return (
            <div
              key={bar.label}
              className="wrap-mini-col"
              title={`${bar.label}: ${bar.activeDays}d active · ${formatMinutes(bar.minutes)}`}
            >
              <div className={`wrap-mini-bar ${val > 0 ? 'is-active' : ''}`} style={{ height: `${pct}%` }} />
              <span className="wrap-mini-lbl">{bar.label}</span>
            </div>
          );
        })}
      </div>
    );
  };

  const renderSlide = () => {
    if (loading && isSelectionMismatch) {
      return (
        <div className="wrap-slide wrap-slide--ice">
          <span className="wrap-eyebrow">GENERATING DECK</span>
          <p className="wrap-body">Aggregating your local study timeline…</p>
        </div>
      );
    }
    if (loadError && !data) {
      return (
        <div className="wrap-slide wrap-slide--ice">
          <span className="wrap-eyebrow">LOAD ERROR</span>
          <p className="wrap-body">{loadError}</p>
        </div>
      );
    }
    if (!data) return null;

    if (slideIdx === 0) {
      return (
        <div key={slideKey} className={`wrap-slide wrap-slide--yellow ${slideAnimClass}`}>
          <span className="wrap-eyebrow wrap-stagger-1">
            PERSONA · {data.periodLabel} · {data.activeDaysInPeriod}/{data.totalDaysInPeriod}D ACTIVE
          </span>
          <h2 className="wrap-hero wrap-stagger-2">{data.persona.title}</h2>
          <div className="flex-col wrap-stagger-3" style={{ gap: '8px' }}>
            <p className="wrap-body">{data.persona.subtitle}</p>
            <span className="font-mono-tech" style={{ fontSize: '12px', fontWeight: 700 }}>
              {data.persona.statLine}
            </span>
            {data.sharesSameDataNote && (
              <span className="font-mono-tech" style={{ fontSize: '11px', opacity: 0.78 }}>
                {data.sharesSameDataNote}
              </span>
            )}
          </div>
        </div>
      );
    }

    if (slideIdx === 1) {
      const top = data.topSubject;
      return (
        <div key={slideKey} className={`wrap-slide wrap-slide--steel ${slideAnimClass}`}>
          <span className="wrap-eyebrow wrap-stagger-1">TOP SUBJECT · {data.periodLabel}</span>
          {top ? (
            <>
              <div className="flex-col wrap-stagger-2" style={{ gap: '6px' }}>
                <h2 className="wrap-hero">{top.name.toUpperCase()}</h2>
                <span className="wrap-stat-big">{animSharePct}% share</span>
              </div>
              <div className="wrap-kv-row wrap-stagger-3">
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
            <p className="wrap-body wrap-stagger-2">No subject activity logged yet in {data.periodLabel}.</p>
          )}
        </div>
      );
    }

    if (slideIdx === 2) {
      const cb = data.comebackChapter;
      return (
        <div key={slideKey} className={`wrap-slide wrap-slide--emerald ${slideAnimClass}`}>
          <span className="wrap-eyebrow wrap-stagger-1">BIGGEST COMEBACK CHAPTER</span>
          {cb ? (
            <>
              <div className="flex-col wrap-stagger-2" style={{ gap: '8px' }}>
                <h2 className="wrap-hero">{cb.chapterTitle.toUpperCase()}</h2>
                <span className="wrap-stat-big">
                  {cb.prevStabilityDays}d → {cb.currentStabilityDays}d
                </span>
              </div>
              <p className="wrap-body wrap-stagger-3">
                {cb.subjectCode} · {cb.revisionsCount} review{cb.revisionsCount === 1 ? '' : 's'} pushed your FSRS memory stability higher.
              </p>
            </>
          ) : (
            <>
              <h2 className="wrap-hero wrap-stagger-2">BUILD YOUR BASELINE</h2>
              <p className="wrap-body wrap-stagger-3">
                Complete spaced-repetition reviews to track which chapter climbs fastest in memory stability.
              </p>
            </>
          )}
        </div>
      );
    }

    if (slideIdx === 3) {
      const rhythm = data.studyRhythm;
      return (
        <div key={slideKey} className={`wrap-slide wrap-slide--ice ${slideAnimClass}`}>
          <span className="wrap-eyebrow wrap-stagger-1">
            STUDY RHYTHM &amp; CONSISTENCY · {data.periodLabel}
          </span>
          <div className="flex-col wrap-stagger-2" style={{ gap: '6px' }}>
            <h2 className="wrap-hero">
              {rhythm.activeDays}/{rhythm.totalDays} DAYS ACTIVE
            </h2>
            <span className="wrap-stat-big">{animCoveragePct}% consistency</span>
          </div>
          <div className="flex-col wrap-stagger-3" style={{ gap: '10px' }}>
            {renderMiniBreakdown(data)}
            <p className="wrap-body">
              {rhythm.peakDayLabel
                ? `Peak day: ${rhythm.peakDayLabel} (${rhythm.peakDayMinutes > 0 ? formatMinutes(rhythm.peakDayMinutes) : `${rhythm.peakDayActions} actions`}).`
                : 'Log a session, lecture, or PYQ batch to reveal your peak study day.'}
            </p>
          </div>
        </div>
      );
    }

    return (
      <div key={slideKey} className={`wrap-slide wrap-slide--metal ${slideAnimClass}`}>
        <span className="wrap-eyebrow wrap-stagger-1">GATE WRAPPED · {data.periodLabel}</span>
        <div className="flex-col wrap-stagger-2" style={{ gap: '6px' }}>
          <h2 className="wrap-hero">{data.persona.title}</h2>
          <p className="wrap-body">{data.shareLine}</p>
        </div>
        <div className="wrap-kv-row wrap-stagger-3">
          <div className="wrap-kv">
            <span className="wrap-kv-num">{formatMinutes(animMinutes)}</span>
            <span className="wrap-kv-lbl">Timed</span>
          </div>
          <div className="wrap-kv">
            <span className="wrap-kv-num">{animPyqs}</span>
            <span className="wrap-kv-lbl">PYQs</span>
          </div>
          <div className="wrap-kv">
            <span className="wrap-kv-num">{animStreak}d</span>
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
                    if (opt.id === period) {
                      const latestKey = data?.availableKeys[0]?.key ?? '';
                      if (periodKey !== latestKey) {
                        setPeriodKey('');
                        setSlideIdx(0);
                        setDir('next');
                        void loadWrapped(opt.id);
                      }
                      return;
                    }
                    setPeriod(opt.id);
                    setPeriodKey('');
                    setSlideIdx(0);
                    setDir('next');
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
              onClick={() => goSlide(idx)}
            >
              <span className="wrap-progress-fill" />
            </button>
          ))}
        </div>

        {renderSlide()}

        <div className="wrap-controls">
          <ActionButton
            size="sm"
            disabled={slideIdx === 0}
            onClick={() => goSlide(slideIdx - 1)}
          >
            <ChevronLeft size={13} aria-hidden="true" />
            Prev
          </ActionButton>

          <span className="font-mono-tech text-muted" style={{ fontSize: '11px' }}>
            {slideIdx + 1} / {TOTAL_SLIDES}
          </span>

          {slideIdx === TOTAL_SLIDES - 1 && data ? (
            <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
              <ActionButton
                size="sm"
                disabled={exportDisabled}
                onClick={() => {
                  if (exportDisabled || !data) return;
                  void shareOrCopyWrappedPng(data).then((outcome) => {
                    if (outcome === 'copied') {
                      onNotify('Copied GATE Wrapped image to clipboard.', 'olive');
                    } else if (outcome === 'failed') {
                      onNotify('Sharing/copying unavailable — use Save PNG instead.', 'amber');
                    }
                  });
                }}
              >
                <Share2 size={13} aria-hidden="true" />
                Share / Copy
              </ActionButton>
              <button
                type="button"
                className="wrap-btn-pop"
                disabled={exportDisabled}
                onClick={() => {
                  if (exportDisabled || !data) return;
                  const saved = exportWrappedPng(data);
                  if (saved) {
                    onNotify('Saved GATE Wrapped PNG card.', 'olive');
                  } else {
                    onNotify('Could not generate PNG card in this browser.', 'red');
                  }
                }}
              >
                <Download size={13} aria-hidden="true" />
                Save PNG
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="wrap-btn-pop"
              onClick={() => goSlide(slideIdx + 1)}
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
