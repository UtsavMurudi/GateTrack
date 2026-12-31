import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { PyqCropSegment, PyqDifficulty, PyqQuestionLink, PyqQuestionType, PyqTestMode } from '@shared/types';
import { getAnswerKeyInputHint, inferQuestionTypeFromAnswerKey } from '@shared/services/pyqShared';
import { api } from '@/utils/api';
import { formatLocalDateTime } from '@/utils/format';
import { ActionButton, PanelFrame, SurfaceCard } from '../ui';
import { PdfQuestionCanvas, prefetchPdfSegments } from './PdfQuestionCanvas';
import { QuestionLinksBar } from './QuestionLinksBar';
import { ArrowLeft, Bookmark, Check, Edit3, Pause, Play, RotateCcw, Send } from 'lucide-react';

interface TestItemView {
  questionId: string;
  order: number;
  response?: string | string[];
  markedForReview?: boolean;
  skipped?: boolean;
  timeSeconds?: number;
  marks: 1 | 2;
  questionType: PyqQuestionType;
  examYear?: number;
  segments: PyqCropSegment[];
  croppedHeightWarning?: boolean;
  correct?: boolean | null;
  selfChecked?: boolean;
  answerKey?: string;
  hasKey?: boolean;
  overridden?: boolean;
  exam?: string;
  examSet?: string;
  subjectHint?: string;
  topicHint?: string;
  links?: PyqQuestionLink[];
  tags?: string[];
  difficulty?: PyqDifficulty;
  difficultyOverridden?: boolean;
  isDescriptive?: boolean;
}

interface TestView {
  id: string;
  title: string;
  mode: PyqTestMode;
  status: 'in_progress' | 'completed';
  strictMode?: boolean;
  untimed?: boolean;
  durationMinutes: number;
  elapsedSeconds: number;
  totalMarks: number;
  score?: number;
  maxScore?: number;
  accuracyPct?: number;
  correctCount?: number;
  wrongCount?: number;
  skippedCount?: number;
  pendingSelfCheckCount?: number;
  items: TestItemView[];
}

function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`
    : `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export interface PyqTestPlayerProps {
  testId: string;
  onExit: () => void;
  onSwitchTest: (nextTestId: string) => void;
  onRefresh: () => Promise<void>;
  onNotify: (message: string, tone?: 'olive' | 'amber' | 'cobalt' | 'red') => void;
}

export const PyqTestPlayer: React.FC<PyqTestPlayerProps> = ({
  testId,
  onExit,
  onSwitchTest,
  onRefresh,
  onNotify,
}) => {
  const [test, setTest] = useState<TestView | null>(null);
  const [idx, setIdx] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [paused, setPaused] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [keyDrafts, setKeyDrafts] = useState<Record<string, string>>({});
  const [keyTypes, setKeyTypes] = useState<Record<string, PyqQuestionType>>({});
  const [keyMarks, setKeyMarks] = useState<Record<string, 1 | 2>>({});
  const [editingKeyIds, setEditingKeyIds] = useState<Set<string>>(() => new Set());
  const [savePermanent, setSavePermanent] = useState(true);
  const [lastSavedLabel, setLastSavedLabel] = useState('');
  const latestStateRef = useRef<{ test: TestView | null; elapsed: number }>({ test: null, elapsed: 0 });

  const load = useCallback(async () => {
    try {
      const res = await api.get<TestView>(`/pyq/tests/${encodeURIComponent(testId)}`);
      setTest(res);
      setElapsed(res.elapsedSeconds || 0);
      setIdx(0);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed loading test.', 'red');
      onExit();
    }
  }, [testId, onExit, onNotify]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    latestStateRef.current = { test, elapsed };
  }, [test, elapsed]);

  // 1-question-ahead PDF prefetch
  useEffect(() => {
    if (!test) return;
    const nextItem = test.items[idx + 1];
    if (nextItem) prefetchPdfSegments(nextItem.segments);
  }, [test, idx]);

  const flushAutosave = useCallback(async (customTest?: TestView, customElapsed?: number) => {
    const t = customTest ?? latestStateRef.current.test;
    const el = customElapsed ?? latestStateRef.current.elapsed;
    if (!t || t.status === 'completed') return;
    try {
      await api.patch(`/pyq/tests/${encodeURIComponent(t.id)}`, {
        elapsedSeconds: el,
        items: t.items.map((it) => ({
          questionId: it.questionId,
          response: it.response,
          markedForReview: it.markedForReview,
          timeSeconds: it.timeSeconds,
        })),
      });
      setLastSavedLabel(formatLocalDateTime(new Date().toISOString()));
    } catch {
      // ignore transient autosave failure (409 after submit is expected)
    }
  }, []);

  // Timer tick + periodic 10s autosave
  useEffect(() => {
    if (!test || test.status === 'completed' || paused) return;
    const timer = window.setInterval(() => {
      setElapsed((prev) => prev + 1);
    }, 1000);
    const autosave = window.setInterval(() => {
      void flushAutosave();
    }, 10_000);
    return () => {
      window.clearInterval(timer);
      window.clearInterval(autosave);
    };
  }, [test?.id, test?.status, paused, flushAutosave]);

  // Auto-pause + flush on tab close / hide (unless strict mode)
  useEffect(() => {
    const onHide = () => {
      void flushAutosave();
      if (document.hidden && latestStateRef.current.test?.status === 'in_progress' && !latestStateRef.current.test?.strictMode) {
        setPaused(true);
      }
    };
    window.addEventListener('beforeunload', onHide);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      window.removeEventListener('beforeunload', onHide);
      document.removeEventListener('visibilitychange', onHide);
    };
  }, [flushAutosave]);

  if (!test) {
    return (
      <PanelFrame padding="md">
        <span className="font-mono-tech text-dim" style={{ fontSize: '12px' }}>Loading test session…</span>
      </PanelFrame>
    );
  }

  const isReview = test.status === 'completed';
  const current = test.items[idx];
  const remainingSec = Math.max(0, test.durationMinutes * 60 - elapsed);

  const updateCurrent = (patch: Partial<TestItemView>) => {
    const prev = latestStateRef.current.test;
    if (!prev) return;
    const items = prev.items.map((it, i) => (i === idx ? { ...it, ...patch } : it));
    const next = { ...prev, items };
    latestStateRef.current = { test: next, elapsed: latestStateRef.current.elapsed };
    setTest(next);
    void flushAutosave(next, latestStateRef.current.elapsed);
  };

  const handleSubmit = async () => {
    setSubmitting(true);
    try {
      await flushAutosave();
      const graded = await api.post<TestView>(`/pyq/tests/${encodeURIComponent(test.id)}/submit`, {
        elapsedSeconds: elapsed,
      });
      setTest(graded);
      await onRefresh();
      onNotify(`Submitted! Score ${graded.score}/${graded.maxScore}`, 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Submit failed.', 'red');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRetakeWrong = async () => {
    try {
      const next = await api.post<TestView>(`/pyq/tests/${encodeURIComponent(test.id)}/retake-wrong`, {});
      onSwitchTest(next.id);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'No wrong or skipped questions.', 'amber');
    }
  };

  const handleSaveOverride = async (item: TestItemView) => {
    const key = (keyDrafts[item.questionId] ?? '').trim();
    if (!key) return;
    const chosenType =
      keyTypes[item.questionId] ??
      (item.questionType === 'UNKNOWN'
        ? inferQuestionTypeFromAnswerKey(key, 'MCQ')
        : item.questionType);
    const chosenMarks = keyMarks[item.questionId] ?? item.marks;
    try {
      await api.put(`/pyq/questions/${encodeURIComponent(item.questionId)}/answer-override`, {
        answerKey: key,
        questionType: chosenType,
        marks: chosenMarks,
        savePermanent,
        testId: test.id,
      });
      setEditingKeyIds((prev) => {
        const next = new Set(prev);
        next.delete(item.questionId);
        return next;
      });
      const reloaded = await api.get<TestView>(`/pyq/tests/${encodeURIComponent(test.id)}`);
      setTest(reloaded);
      await onRefresh();
      onNotify(
        savePermanent ? 'Saved verified key & regraded test.' : 'Regraded this test only.',
        'olive',
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed saving key.', 'red');
    }
  };

  const handleSetDifficulty = async (item: TestItemView, nextDiff: string) => {
    try {
      await api.put(`/pyq/questions/${encodeURIComponent(item.questionId)}/difficulty-override`, {
        difficulty: nextDiff || null,
      });
      const reloaded = await api.get<TestView>(`/pyq/tests/${encodeURIComponent(test.id)}`);
      setTest(reloaded);
      onNotify('Updated difficulty rating.', 'cobalt');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed updating difficulty.', 'red');
    }
  };

  const handleDrillTag = async (tag: string) => {
    try {
      const next = await api.post<TestView>('/pyq/tests', {
        mode: 'custom_mock',
        title: `Tag Drill · #${tag}`,
        count: 5,
        tags: [tag],
      });
      onSwitchTest(next.id);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : `No more questions tagged #${tag}.`, 'amber');
    }
  };

  const hasResp = (it: TestItemView) =>
    it.response !== undefined && (Array.isArray(it.response) ? it.response.length > 0 : it.response.trim().length > 0);

  return (
    <div className="flex-col gap-3">
      {/* Header Bar */}
      <SurfaceCard
        code={isReview ? 'REVIEW MODE' : test.strictMode ? 'STRICT EXAM MODE' : 'ACTIVE TEST'}
        title={test.title}
        status={isReview ? 'olive' : 'cobalt'}
        headerRight={
          <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
            {!isReview && !test.untimed && (
              <span className="pace-timer-pill tabular-nums" style={{ padding: '5px 12px', fontSize: '12px', fontWeight: 700 }}>
                {formatClock(remainingSec)}
              </span>
            )}
            {!isReview && test.untimed && (
              <span className="badge badge-neutral">Untimed · {formatClock(elapsed)}</span>
            )}
            {!isReview && !test.strictMode && (
              <ActionButton size="sm" variant="ghost" onClick={() => setPaused((p) => !p)}>
                {paused ? <Play size={12} /> : <Pause size={12} />}
                {paused ? 'Resume' : 'Pause'}
              </ActionButton>
            )}
            {!isReview && (
              <ActionButton size="sm" variant="primary" status="olive" disabled={submitting} onClick={() => void handleSubmit()}>
                <Send size={12} /> {submitting ? 'Submitting…' : 'Submit'}
              </ActionButton>
            )}
            {isReview && (
              <ActionButton size="sm" variant="primary" onClick={() => void handleRetakeWrong()}>
                <RotateCcw size={12} /> Retake Wrong / Skipped
              </ActionButton>
            )}
            <ActionButton size="sm" variant="ghost" onClick={() => { void flushAutosave(); onExit(); }}>
              <ArrowLeft size={12} /> Back
            </ActionButton>
          </div>
        }
      >
        {isReview ? (
          <div className="grid-4" style={{ gap: '10px' }}>
            <PanelFrame padding="sm">
              <div className="section-label-muted" style={{ fontSize: '11px' }}>SCORE</div>
              <div className="font-mono-tech text-bright tabular-nums" style={{ fontSize: '18px', fontWeight: 700 }}>
                {test.score}/{test.maxScore}
              </div>
            </PanelFrame>
            <PanelFrame padding="sm">
              <div className="section-label-muted" style={{ fontSize: '11px' }}>ACCURACY</div>
              <div className="font-mono-tech text-olive tabular-nums" style={{ fontSize: '18px', fontWeight: 700 }}>
                {test.accuracyPct !== undefined ? `${test.accuracyPct}%` : '—'}
              </div>
            </PanelFrame>
            <PanelFrame padding="sm">
              <div className="section-label-muted" style={{ fontSize: '11px' }}>RIGHT / WRONG / SKIP</div>
              <div className="font-mono-tech tabular-nums" style={{ fontSize: '16px', fontWeight: 700 }}>
                <span className="text-olive">{test.correctCount}</span> /{' '}
                <span className="text-red">{test.wrongCount}</span> /{' '}
                <span className="text-dim">{test.skippedCount}</span>
              </div>
            </PanelFrame>
            <PanelFrame padding="sm">
              <div className="section-label-muted" style={{ fontSize: '11px' }}>SELF-CHECK</div>
              <div className="font-mono-tech text-amber tabular-nums" style={{ fontSize: '18px', fontWeight: 700 }}>
                {test.pendingSelfCheckCount ?? 0}
              </div>
            </PanelFrame>
          </div>
        ) : (
          <div className="flex-between font-mono-tech text-dim" style={{ fontSize: '11px' }}>
            <span>
              Question {idx + 1} of {test.items.length} · {test.totalMarks} marks total
            </span>
            <span>{lastSavedLabel ? `Autosaved ${lastSavedLabel}` : 'Autosave active'}</span>
          </div>
        )}
      </SurfaceCard>

      <div className="grid-3" style={{ gridTemplateColumns: 'minmax(0, 1fr) 260px', gap: '14px', alignItems: 'start' }}>
        {/* Active Question */}
        {current && (
          <SurfaceCard
            code={
              isReview
                ? `${current.exam ?? 'GATE'}${current.examYear ? ` ${current.examYear}` : ''}${current.examSet ? ` · ${current.examSet}` : ''} · ${current.subjectHint ?? ''}`
                : `${current.examYear ? `GATE ${current.examYear}` : 'GATE'} · ${current.questionType} · ${current.marks}M`
            }
            title={
              isReview
                ? `Q${current.order} · ${current.topicHint ?? current.questionId}`
                : `Question ${current.order}`
            }
            status={
              isReview
                ? current.correct === true
                  ? 'olive'
                  : current.correct === false
                    ? 'red'
                    : 'amber'
                : current.markedForReview
                  ? 'amber'
                  : 'cobalt'
            }
            headerRight={
              <div className="flex-row gap-2">
                <span className="badge badge-neutral">{current.questionType === 'UNKNOWN' ? 'SELF-CHECK' : current.questionType}</span>
                <span className="badge badge-cobalt tabular-nums">{current.marks}M</span>
                {!isReview && (
                  <ActionButton
                    size="sm"
                    variant="ghost"
                    title="Flag this question to revisit before submitting"
                    aria-pressed={Boolean(current.markedForReview)}
                    onClick={() => updateCurrent({ markedForReview: !current.markedForReview })}
                  >
                    <Bookmark size={12} fill={current.markedForReview ? 'currentColor' : 'none'} />
                    Mark
                  </ActionButton>
                )}
              </div>
            }
          >
            <PdfQuestionCanvas
              segments={current.segments}
              croppedHeightWarning={current.croppedHeightWarning}
              label={`Question ${current.order}`}
            />

            {/* Answer Controls */}
            {!isReview ? (
              <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center', paddingTop: '8px' }}>
                {current.questionType === 'MSQ' ? (
                  ['A', 'B', 'C', 'D'].map((opt) => {
                    const arr = Array.isArray(current.response) ? current.response : [];
                    const active = arr.includes(opt);
                    return (
                      <button
                        key={opt}
                        type="button"
                        className="declutter-chip"
                        aria-pressed={active}
                        onClick={() =>
                          updateCurrent({
                            response: active ? arr.filter((x) => x !== opt) : [...arr, opt],
                          })
                        }
                      >
                        {active && <Check size={11} />} Option {opt}
                      </button>
                    );
                  })
                ) : current.questionType === 'NAT' ? (
                  <input
                    className="field-input tabular-nums"
                    style={{ width: '160px' }}
                    placeholder="Enter numeric value"
                    value={typeof current.response === 'string' ? current.response : ''}
                    onChange={(e) => updateCurrent({ response: e.target.value })}
                  />
                ) : (
                  ['A', 'B', 'C', 'D'].map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      className="declutter-chip"
                      aria-pressed={current.response === opt}
                      onClick={() => updateCurrent({ response: current.response === opt ? '' : opt })}
                    >
                      Option {opt}
                    </button>
                  ))
                )}
                {hasResp(current) && (
                  <ActionButton size="sm" variant="ghost" onClick={() => updateCurrent({ response: '' })}>
                    Clear
                  </ActionButton>
                )}
              </div>
            ) : (
              <div className="flex-col gap-2" style={{ paddingTop: '8px', borderTop: '1px solid var(--border-subtle)' }}>
                <div className="flex-between flex-wrap gap-2">
                  <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
                    <span className="badge badge-neutral">
                      Yours: {Array.isArray(current.response) ? current.response.join(';') || 'Skipped' : current.response || 'Skipped'}
                    </span>
                    <span className={`badge ${current.hasKey ? 'badge-olive' : 'badge-amber'}`}>
                      Key: {current.answerKey || 'Unkeyed (Self-Check)'}
                      {current.overridden ? ' · Verified' : ''}
                    </span>
                    <select
                      className="field-select"
                      aria-label="Override difficulty"
                      style={{ width: 'auto', padding: '3px 8px', fontSize: '11px' }}
                      value={current.difficulty ?? 'untagged'}
                      onChange={(e) => void handleSetDifficulty(current, e.target.value)}
                    >
                      <option value="untagged">Untagged</option>
                      <option value="easy">Easy</option>
                      <option value="normal">Normal</option>
                      <option value="difficult">Difficult</option>
                    </select>
                  </div>
                  <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
                    {current.hasKey && !editingKeyIds.has(current.questionId) && (
                      <ActionButton
                        size="sm"
                        variant="ghost"
                        title="Override the extracted answer key, question type, or marks"
                        onClick={() => {
                          setKeyDrafts((prev) => ({ ...prev, [current.questionId]: current.answerKey ?? '' }));
                          setKeyTypes((prev) => ({
                            ...prev,
                            [current.questionId]: current.questionType === 'UNKNOWN' ? 'MCQ' : current.questionType,
                          }));
                          setKeyMarks((prev) => ({ ...prev, [current.questionId]: current.marks }));
                          setEditingKeyIds((prev) => {
                            const next = new Set(prev);
                            next.add(current.questionId);
                            return next;
                          });
                        }}
                      >
                        <Edit3 size={11} /> Edit Key
                      </ActionButton>
                    )}
                    <QuestionLinksBar links={current.links} />
                  </div>
                </div>

                {current.tags && current.tags.length > 0 && (
                  <div className="flex-row gap-1 flex-wrap" style={{ alignItems: 'center' }}>
                    <span className="section-label-muted" style={{ fontSize: '11px', marginRight: '2px' }}>
                      DRILL TAG:
                    </span>
                    {current.tags
                      .filter((t) => !/^(one-mark|two-marks|easy|normal|difficult|descriptive)$/i.test(t))
                      .slice(0, 8)
                      .map((t) => (
                        <button
                          key={t}
                          type="button"
                          className="badge badge-cobalt"
                          style={{ cursor: 'pointer', fontSize: '11px', border: 'none' }}
                          title={`Start a 5-question drill on #${t}`}
                          onClick={() => void handleDrillTag(t)}
                        >
                          Drill #{t}
                        </button>
                      ))}
                  </div>
                )}

                {(!current.hasKey || editingKeyIds.has(current.questionId)) && (() => {
                  const selectedOverrideType =
                    keyTypes[current.questionId] ??
                    (current.questionType === 'UNKNOWN'
                      ? inferQuestionTypeFromAnswerKey(keyDrafts[current.questionId] ?? '', 'MCQ')
                      : current.questionType);
                  const keyHint = getAnswerKeyInputHint(selectedOverrideType);
                  return (
                    <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
                      <input
                        className="field-input"
                        style={{ width: '140px', padding: '5px 8px' }}
                        placeholder={keyHint.placeholder}
                        aria-label={keyHint.ariaLabel}
                        spellCheck={false}
                        value={keyDrafts[current.questionId] ?? (current.hasKey ? (current.answerKey ?? '') : '')}
                        onChange={(e) => {
                          const val = e.target.value;
                          setKeyDrafts((prev) => ({ ...prev, [current.questionId]: val }));
                        }}
                      />
                      <select
                        className="field-select"
                        aria-label="Key override question type"
                        style={{ width: '92px', padding: '4px 6px', fontSize: '11px' }}
                        value={selectedOverrideType}
                        onChange={(e) =>
                          setKeyTypes((prev) => ({ ...prev, [current.questionId]: e.target.value as PyqQuestionType }))
                        }
                      >
                        <option value="MCQ">MCQ</option>
                        <option value="MSQ">MSQ</option>
                        <option value="NAT">NAT</option>
                      </select>
                    <select
                      className="field-select"
                      aria-label="Key override marks"
                      style={{ width: '68px', padding: '4px 6px', fontSize: '11px' }}
                      value={String(keyMarks[current.questionId] ?? current.marks)}
                      onChange={(e) =>
                        setKeyMarks((prev) => ({ ...prev, [current.questionId]: Number(e.target.value) === 2 ? 2 : 1 }))
                      }
                    >
                      <option value="1">1M</option>
                      <option value="2">2M</option>
                    </select>
                    <label className="font-mono-tech text-dim flex-row gap-1" style={{ fontSize: '11px', alignItems: 'center' }}>
                      <input type="checkbox" checked={savePermanent} onChange={(e) => setSavePermanent(e.target.checked)} />
                      Save as verified key for future tests &amp; reviews
                    </label>
                    <ActionButton size="sm" variant="primary" onClick={() => void handleSaveOverride(current)}>
                      Save &amp; Regrade
                    </ActionButton>
                    {current.hasKey && (
                      <ActionButton
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          setEditingKeyIds((prev) => {
                            const next = new Set(prev);
                            next.delete(current.questionId);
                            return next;
                          })
                        }
                      >
                        Cancel
                      </ActionButton>
                    )}
                    </div>
                  );
                })()}
              </div>
            )}

            <div className="flex-between" style={{ paddingTop: '8px' }}>
              <ActionButton size="sm" disabled={idx <= 0} onClick={() => setIdx((n) => Math.max(0, n - 1))}>
                Previous
              </ActionButton>
              <ActionButton size="sm" variant="primary" disabled={idx >= test.items.length - 1} onClick={() => setIdx((n) => Math.min(test.items.length - 1, n + 1))}>
                Next Question
              </ActionButton>
            </div>
          </SurfaceCard>
        )}

        {/* Palette */}
        <SurfaceCard code="PALETTE" title="Questions" status="cobalt">
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: '6px' }}>
            {test.items.map((it, i) => {
              const active = i === idx;
              const tone = isReview
                ? it.correct === true
                  ? 'var(--status-positive-bg)'
                  : it.correct === false
                    ? 'var(--status-negative-soft)'
                    : 'var(--bg-canvas)'
                : it.markedForReview
                  ? 'var(--control-selected)'
                  : hasResp(it)
                    ? 'var(--status-positive-bg)'
                    : 'var(--bg-canvas)';
              return (
                <button
                  key={it.questionId}
                  type="button"
                  onClick={() => setIdx(i)}
                  className="font-mono-tech tabular-nums"
                  style={{
                    padding: '7px 0',
                    borderRadius: '6px',
                    fontSize: '11.5px',
                    fontWeight: 700,
                    cursor: 'pointer',
                    background: tone,
                    color: 'var(--text-primary)',
                    border: active ? '2px solid var(--control-selected-line)' : '1px solid var(--border-subtle)',
                  }}
                >
                  {it.order}
                </button>
              );
            })}
          </div>
        </SurfaceCard>
      </div>
    </div>
  );
};
