import React, { useCallback, useEffect, useRef, useState } from 'react';
import type {
  OnThisDayResponse,
  RecallCard,
  RecallCardDeck,
  RecallCardOrigin,
  RecallStatusResponse,
} from '@shared/types';
import { api } from '@/utils/api';
import { formatDateShort } from '@/utils/format';
import { ActionButton, PanelFrame, SurfaceCard } from '../ui';
import { ArrowRight, Eye, EyeOff, RefreshCw, SkipForward, Sparkles } from 'lucide-react';

export interface OnThisDayCardProps {
  onNavigate: (tab: string) => void;
  onNotify?: (message: string, tone?: 'olive' | 'amber' | 'cobalt' | 'red') => void;
}

const OPTION_LETTERS = ['A', 'B', 'C', 'D'] as const;

function originBadgeMeta(origin: RecallCardOrigin): { label: string; className: string } {
  switch (origin) {
    case 'local_pdf':
      return { label: 'PDF', className: 'badge badge-olive' };
    case 'local_plus_web':
      return { label: 'PDF+WEB', className: 'badge badge-olive' };
    case 'web_only':
      return { label: 'WEB', className: 'badge badge-cobalt' };
    case 'ai_no_pdf':
    default:
      return { label: 'AI (NO PDF)', className: 'badge badge-neutral' };
  }
}

export const OnThisDayCard: React.FC<OnThisDayCardProps> = ({ onNavigate, onNotify }) => {
  const [data, setData] = useState<OnThisDayResponse | null>(null);
  const [recallStatus, setRecallStatus] = useState<RecallStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [shuffling, setShuffling] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [inlineError, setInlineError] = useState<string | null>(null);
  const [inlineWarning, setInlineWarning] = useState<string | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [selectedOption, setSelectedOption] = useState<number | null>(null);
  const autoAttemptedKeysRef = useRef<Set<string>>(new Set());

  const load = useCallback(async (excludeId?: string, cardIndex?: number) => {
    const params = new URLSearchParams();
    if (excludeId) params.set('excludeId', excludeId);
    if (typeof cardIndex === 'number' && cardIndex >= 0) params.set('cardIndex', String(cardIndex));
    const qs = params.toString();
    const res = await api.get<OnThisDayResponse>(`/highlights/on-this-day${qs ? `?${qs}` : ''}`, {
      snapshotKey: !excludeId && cardIndex === undefined ? 'on-this-day' : undefined,
      useSnapshotOnOffline: !excludeId && cardIndex === undefined,
    });
    setData(res);
    return res;
  }, []);

  const loadStatus = useCallback(async () => {
    try {
      const s = await api.get<RecallStatusResponse>('/highlights/recall/status');
      setRecallStatus(s);
      return s;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([load(), loadStatus()])
      .catch(() => {
        // Leave null cleanly if offline with no snapshot
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [load, loadStatus]);

  const generateDeck = useCallback(
    async (chapterKey: string, mode: 'auto' | 'manual') => {
      setGenerating(true);
      setInlineError(null);
      setInlineWarning(null);
      try {
        const res = await api.post<{
          ok: boolean;
          skipped?: boolean;
          reason?: string;
          warning?: string;
          deck?: RecallCardDeck;
          status: RecallStatusResponse;
        }>('/highlights/recall/generate', { chapterKey, mode }, { timeoutMs: 65_000 });
        setRecallStatus(res.status);
        if (res.warning) setInlineWarning(res.warning);
        if (!res.skipped && res.deck) {
          setRevealed(false);
          setSelectedOption(null);
          const refreshed = await api.get<OnThisDayResponse>(
            `/highlights/on-this-day?chapterKey=${encodeURIComponent(chapterKey)}&cardIndex=0`,
          );
          setData(refreshed);
          if (mode === 'manual') {
            onNotify?.(
              res.warning
                ? `Generated ${res.deck.cards.length} recall cards (${res.warning})`
                : `Generated ${res.deck.cards.length} grounded recall cards.`,
              res.warning ? 'amber' : 'olive',
            );
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to generate recall cards.';
        if (mode === 'manual') {
          setInlineError(msg);
          onNotify?.(msg, 'red');
        }
      } finally {
        setGenerating(false);
      }
    },
    [load, onNotify],
  );

  // Auto-generate ONLY the currently visible uncached chapter (capped at 3/day on server, guarded against StrictMode double-calls)
  useEffect(() => {
    const roulette = data?.roulette;
    if (!roulette || !recallStatus) return;
    if (generating) return;
    if (!recallStatus.keyConfigured || !recallStatus.autoGenerateEnabled) return;
    if (roulette.source !== 'fallback') return;
    if (recallStatus.autoGenUsedToday >= recallStatus.autoGenDailyCap) return;
    if (autoAttemptedKeysRef.current.has(roulette.id)) return;

    autoAttemptedKeysRef.current.add(roulette.id);
    void generateDeck(roulette.id, 'auto');
  }, [data?.roulette, recallStatus, generating, generateDeck]);

  // Cycle inside cached 5-card deck instantaneously (zero API cost), otherwise rotate topic
  const handleShuffleCard = async () => {
    const roulette = data?.roulette;
    if (!roulette) return;
    setRevealed(false);
    setSelectedOption(null);
    setInlineError(null);
    if (roulette.source === 'gemini' && (roulette.deckSize ?? 0) > 1) {
      const nextIdx = ((roulette.deckIndex ?? 0) + 1) % roulette.deckSize!;
      setShuffling(true);
      try {
        // Pin to the exact active chapterKey so Shuffle advances 1/5 -> 2/5 -> ... even after Next Topic
        const res = await api.get<OnThisDayResponse>(
          `/highlights/on-this-day?chapterKey=${encodeURIComponent(roulette.id)}&cardIndex=${nextIdx}`,
        );
        setData(res);
      } finally {
        setShuffling(false);
      }
      return;
    }
    await handleNextTopic();
  };

  const handleNextTopic = async () => {
    if (!data?.roulette) return;
    setShuffling(true);
    setRevealed(false);
    setSelectedOption(null);
    setInlineError(null);
    setInlineWarning(null);
    try {
      await load(data.roulette.id, 0);
    } finally {
      setShuffling(false);
    }
  };

  if (loading && !data) return null;
  if (!data) return null;

  const daysUntilFirstEcho = Math.max(0, 30 - data.daysTracked);
  const roulette = data.roulette;
  const activeCard: RecallCard | undefined = roulette?.activeCard;
  const originMeta = activeCard ? originBadgeMeta(activeCard.origin) : null;
  const isMcq = activeCard?.format === 'mcq' && Array.isArray(activeCard.options) && activeCard.options.length === 4;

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
            <div className="flex-between gap-2 flex-wrap">
              <div className="flex-row gap-2" style={{ alignItems: 'center' }}>
                <span className="font-mono-tech" style={{ fontSize: '10px', fontWeight: 700, letterSpacing: '0.09em', opacity: 0.85 }}>
                  60S RECALL ROULETTE
                </span>
                {roulette?.source === 'gemini' && (roulette.deckSize ?? 0) > 0 && (
                  <span className="font-mono-tech" style={{ fontSize: '10px', opacity: 0.78 }}>
                    {(roulette.deckIndex ?? 0) + 1}/{roulette.deckSize}
                  </span>
                )}
              </div>
              {roulette && (
                <div className="flex-row gap-1 flex-wrap" style={{ alignItems: 'center' }}>
                  <ActionButton
                    size="sm"
                    disabled={shuffling || generating}
                    onClick={() => void handleShuffleCard()}
                    aria-label={
                      roulette.source === 'gemini' && (roulette.deckSize ?? 0) > 1
                        ? 'Shuffle next card in deck'
                        : 'Pick another forgotten topic'
                    }
                  >
                    <RefreshCw size={11} aria-hidden="true" />
                    Shuffle
                  </ActionButton>
                  <ActionButton
                    size="sm"
                    disabled={shuffling || generating}
                    onClick={() => void handleNextTopic()}
                    aria-label="Next topic"
                    title="Rotate to next forgotten topic"
                  >
                    <SkipForward size={11} aria-hidden="true" />
                    Next Topic
                  </ActionButton>
                </div>
              )}
            </div>

            {!roulette ? (
              <p className="font-mono-tech" style={{ margin: 0, fontSize: '12px', lineHeight: 1.5 }}>
                No revision chapters or error entries yet. Complete a chapter or log an F/C/S/T trap to unlock quick recall prompts.
              </p>
            ) : (
              <>
                <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
                  <span className="badge badge-amber">{roulette.subjectCode}</span>
                  {activeCard ? (
                    <>
                      <span className="badge badge-neutral">{activeCard.kind.toUpperCase()}</span>
                      {originMeta && <span className={originMeta.className}>{originMeta.label}</span>}
                    </>
                  ) : (
                    <span className="badge badge-neutral">FALLBACK</span>
                  )}
                  {roulette.isOutdated && (
                    <span className="badge otd-badge-outdated">OUTDATED</span>
                  )}
                  <span className="font-mono-tech" style={{ fontSize: '12px', fontWeight: 700 }}>
                    {roulette.title}
                  </span>
                  <span className="font-mono-tech" style={{ fontSize: '11px', opacity: 0.78 }}>
                    ({roulette.daysSinceTouched}d untouched)
                  </span>
                </div>

                <p className="font-mono-tech" style={{ margin: 0, fontSize: '12px', lineHeight: 1.55, whiteSpace: 'pre-wrap' }}>
                  {roulette.prompt}
                </p>

                {isMcq && activeCard.options && (
                  <div className="otd-mcq-options" role="group" aria-label="Quick MCQ options">
                    {activeCard.options.map((opt, idx) => {
                      const picked = selectedOption === idx;
                      const isCorrect = idx === activeCard.correctOptionIdx;
                      const showResult = selectedOption !== null || revealed;
                      const cls = [
                        'otd-mcq-option',
                        picked && !showResult ? 'is-selected' : '',
                        showResult && isCorrect ? 'is-correct' : '',
                        showResult && picked && !isCorrect ? 'is-incorrect' : '',
                      ]
                        .filter(Boolean)
                        .join(' ');
                      return (
                        <button
                          key={idx}
                          type="button"
                          className={cls}
                          onClick={() => {
                            setSelectedOption(idx);
                            setRevealed(true);
                          }}
                        >
                          <span className="otd-mcq-letter">{OPTION_LETTERS[idx]}.</span>
                          <span>{opt}</span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {revealed && (
                  <div className="otd-reveal-box">
                    <strong>{activeCard ? 'Core Rule / Trap Check:' : 'Note / Fix Rule:'}</strong>{' '}
                    {roulette.answerReveal}
                    {activeCard?.sources && activeCard.sources.length > 0 && (
                      <>
                        <div className="otd-source-row">
                          {activeCard.sources.map((src, i) =>
                            src.url ? (
                              <a
                                key={`${src.label}-${i}`}
                                href={src.url}
                                target="_blank"
                                rel="noreferrer"
                                className="otd-source-chip"
                              >
                                {src.label}
                              </a>
                            ) : (
                              <span key={`${src.label}-${i}`} className="otd-source-chip">
                                {src.label}
                              </span>
                            ),
                          )}
                        </div>
                        {activeCard.sources[0]?.excerpt && (
                          <div className="otd-excerpt">“{activeCard.sources[0].excerpt}”</div>
                        )}
                      </>
                    )}
                  </div>
                )}

                {inlineWarning && (
                  <span className="font-mono-tech" style={{ fontSize: '10.5px', opacity: 0.9 }}>
                    ⚠ {inlineWarning}
                  </span>
                )}
                {inlineError && (
                  <span className="font-mono-tech" style={{ fontSize: '10.5px', color: '#ffd2d2' }}>
                    {inlineError}
                  </span>
                )}
                {recallStatus && !recallStatus.keyConfigured && roulette.source === 'fallback' && (
                  <span className="font-mono-tech" style={{ fontSize: '10.5px', opacity: 0.8 }}>
                    Showing fallback prompt —{' '}
                    <button
                      type="button"
                      onClick={() => onNavigate('settings')}
                      style={{
                        background: 'none',
                        border: 'none',
                        padding: 0,
                        color: 'inherit',
                        font: 'inherit',
                        fontWeight: 700,
                        textDecoration: 'underline',
                        cursor: 'pointer',
                      }}
                    >
                      add Gemini API key in Settings → Recall AI
                    </button>{' '}
                    for grounded cards.
                  </span>
                )}

                <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
                  <ActionButton
                    size="sm"
                    onClick={() => setRevealed((v) => !v)}
                  >
                    {revealed ? <EyeOff size={12} aria-hidden="true" /> : <Eye size={12} aria-hidden="true" />}
                    {revealed ? 'Hide Answer' : isMcq ? 'Reveal Rule' : 'Reveal Answer'}
                  </ActionButton>
                  {recallStatus?.keyConfigured && (
                    <ActionButton
                      size="sm"
                      disabled={generating}
                      onClick={() => void generateDeck(roulette.id, 'manual')}
                    >
                      <Sparkles size={12} aria-hidden="true" />
                      {generating
                        ? 'Generating…'
                        : roulette.source === 'gemini'
                          ? 'Regenerate'
                          : 'Generate Cards'}
                    </ActionButton>
                  )}
                  <ActionButton
                    size="sm"
                    status="cobalt"
                    onClick={() => onNavigate(roulette.targetTab)}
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
