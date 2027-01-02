import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { PyqChapterCoverageSummary, PyqCropSegment, PyqDifficulty, PyqListSummary, PyqQuestionLink, PyqQuestionType, PyqTestMode, Subject } from '@shared/types';
import { getAnswerKeyInputHint, inferQuestionTypeFromAnswerKey } from '@shared/services/pyqShared';
import { api } from '@/utils/api';
import { formatLocalDateTime } from '@/utils/format';
import { pickAxisJumpIndex, type RadarAxisDatum } from '@/utils/testRadar';
import { ActionButton, ConfirmModal, FieldInput, Modal, PanelFrame, SurfaceCard } from '../ui';
import { AccuracyRadarChart } from './AccuracyRadarChart';
import { PdfQuestionCanvas, prefetchPdfSegments } from './PdfQuestionCanvas';
import { QuestionLinksBar } from './QuestionLinksBar';
import { QuestionListsPopover } from './QuestionListsPopover';
import { ArrowLeft, Bookmark, Check, Edit3, Flag, ListPlus, Pause, Play, Plus, RotateCcw, Send } from 'lucide-react';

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
  bookmarked?: boolean;
  listIds?: string[];
  correct?: boolean | null;
  selfChecked?: boolean;
  answerKey?: string;
  hasKey?: boolean;
  overridden?: boolean;
  exam?: string;
  examSet?: string;
  subjectHint?: string;
  topicHint?: string;
  subjectId?: string;
  chapterId?: string;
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
  chapterCoverage?: PyqChapterCoverageSummary;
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
  subjects?: Subject[];
  onExit: () => void;
  onSwitchTest: (nextTestId: string) => void;
  onRefresh: () => Promise<void>;
  onNotify: (message: string, tone?: 'olive' | 'amber' | 'cobalt' | 'red') => void;
}

export const PyqTestPlayer: React.FC<PyqTestPlayerProps> = ({
  testId,
  subjects = [],
  onExit,
  onSwitchTest,
  onRefresh,
  onNotify,
}) => {
  const [test, setTest] = useState<TestView | null>(null);
  const [idx, setIdx] = useState(0);
  const [reviewTab, setReviewTab] = useState<'summary' | 'questions'>('summary');
  const [confirmSubmitOpen, setConfirmSubmitOpen] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [paused, setPaused] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [keyDrafts, setKeyDrafts] = useState<Record<string, string>>({});
  const [keyTypes, setKeyTypes] = useState<Record<string, PyqQuestionType>>({});
  const [keyMarks, setKeyMarks] = useState<Record<string, 1 | 2>>({});
  const [editingKeyIds, setEditingKeyIds] = useState<Set<string>>(() => new Set());
  const [savePermanent, setSavePermanent] = useState(true);
  const [lastSavedLabel, setLastSavedLabel] = useState('');
  const [lists, setLists] = useState<PyqListSummary[]>([]);
  const [bulkSaveOpen, setBulkSaveOpen] = useState(false);
  const [bulkListName, setBulkListName] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkError, setBulkError] = useState('');
  const latestStateRef = useRef<{ test: TestView | null; elapsed: number }>({ test: null, elapsed: 0 });
  const loadSeqRef = useRef(0);

  const loadLists = useCallback(async () => {
    try {
      const res = await api.get<{ lists: PyqListSummary[] }>('/pyq/lists');
      setLists(res.lists ?? []);
    } catch {
      // ignore if unavailable
    }
  }, []);

  useEffect(() => {
    void loadLists();
  }, [loadLists]);

  const toggleItemBookmark = async (questionId: string) => {
    try {
      const res = await api.post<{ bookmarked: boolean }>(
        `/pyq/questions/${encodeURIComponent(questionId)}/bookmark`,
        {},
      );
      setTest((prev) =>
        prev
          ? {
              ...prev,
              items: prev.items.map((it) =>
                it.questionId === questionId ? { ...it, bookmarked: res.bookmarked } : it,
              ),
            }
          : prev,
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Bookmark update failed.', 'red');
    }
  };

  const toggleItemInList = async (questionId: string, listId: string) => {
    try {
      const res = await api.post<{ inList: boolean; lists: PyqListSummary[] }>(
        `/pyq/lists/${encodeURIComponent(listId)}/questions/${encodeURIComponent(questionId)}`,
        {},
      );
      setLists(res.lists);
      setTest((prev) =>
        prev
          ? {
              ...prev,
              items: prev.items.map((it) => {
                if (it.questionId !== questionId) return it;
                const cur = it.listIds ?? [];
                const next = res.inList
                  ? [...new Set([...cur, listId])]
                  : cur.filter((x) => x !== listId);
                return { ...it, listIds: next };
              }),
            }
          : prev,
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed updating list.', 'red');
    }
  };

  const handleCreateListWithQuestion = async (questionId: string, name: string): Promise<boolean> => {
    const created = await api.post<{ list: { id: string; name: string }; lists: PyqListSummary[] }>(
      '/pyq/lists',
      { name },
    );
    setLists(created.lists);
    const added = await api.post<{ lists: PyqListSummary[] }>(
      `/pyq/lists/${encodeURIComponent(created.list.id)}/questions/${encodeURIComponent(questionId)}`,
      { member: true },
    );
    setLists(added.lists);
    setTest((prev) =>
      prev
        ? {
            ...prev,
            items: prev.items.map((it) =>
              it.questionId === questionId
                ? { ...it, listIds: [...new Set([...(it.listIds ?? []), created.list.id])] }
                : it,
            ),
          }
        : prev,
    );
    onNotify(`Saved to new list "${created.list.name}".`, 'olive');
    return true;
  };

  const saveWrongToList = async (listId: string, listName: string) => {
    if (!test) return;
    const wrongIds = test.items.filter((it) => it.correct === false).map((it) => it.questionId);
    if (wrongIds.length === 0) return;
    setBulkBusy(true);
    setBulkError('');
    try {
      const res = await api.post<{ addedCount: number; lists: PyqListSummary[] }>(
        `/pyq/lists/${encodeURIComponent(listId)}/questions/bulk`,
        { questionIds: wrongIds },
      );
      setLists(res.lists);
      const wrongSet = new Set(wrongIds);
      setTest((prev) =>
        prev
          ? {
              ...prev,
              items: prev.items.map((it) =>
                wrongSet.has(it.questionId)
                  ? { ...it, listIds: [...new Set([...(it.listIds ?? []), listId])] }
                  : it,
              ),
            }
          : prev,
      );
      setBulkSaveOpen(false);
      setBulkListName('');
      onNotify(
        res.addedCount > 0
          ? `Added ${res.addedCount} wrong question${res.addedCount === 1 ? '' : 's'} to "${listName}".`
          : `All wrong questions are already in "${listName}".`,
        'olive',
      );
    } catch (err) {
      setBulkError(err instanceof Error ? err.message : 'Failed saving wrong questions.');
    } finally {
      setBulkBusy(false);
    }
  };

  const handleCreateAndSaveWrong = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = bulkListName.trim();
    if (!trimmed) {
      setBulkError('Enter a list name.');
      return;
    }
    setBulkBusy(true);
    setBulkError('');
    try {
      const created = await api.post<{ list: { id: string; name: string }; lists: PyqListSummary[] }>(
        '/pyq/lists',
        { name: trimmed },
      );
      setLists(created.lists);
      await saveWrongToList(created.list.id, created.list.name);
    } catch (err) {
      setBulkError(err instanceof Error ? err.message : 'Failed creating list.');
      setBulkBusy(false);
    }
  };

  useEffect(() => {
    const seq = ++loadSeqRef.current;
    const controller = new AbortController();
    setPaused(false);
    setKeyDrafts({});
    setKeyTypes({});
    setKeyMarks({});
    setEditingKeyIds(new Set());
    setLastSavedLabel('');
    setBulkSaveOpen(false);
    setBulkListName('');
    setBulkBusy(false);
    setBulkError('');
    setConfirmSubmitOpen(false);
    setReviewTab('summary');
    setIdx(0);
    setTest(null);
    latestStateRef.current = { test: null, elapsed: 0 };

    void (async () => {
      try {
        const res = await api.get<TestView>(`/pyq/tests/${encodeURIComponent(testId)}`, {
          signal: controller.signal,
        });
        if (controller.signal.aborted || seq !== loadSeqRef.current) return;
        setTest(res);
        setElapsed(res.elapsedSeconds || 0);
        latestStateRef.current = { test: res, elapsed: res.elapsedSeconds || 0 };
      } catch (err) {
        if (controller.signal.aborted || seq !== loadSeqRef.current) return;
        onNotify(err instanceof Error ? err.message : 'Failed loading test.', 'red');
        onExit();
      }
    })();

    return () => {
      controller.abort();
    };
  }, [testId, onExit, onNotify]);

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
      setConfirmSubmitOpen(false);
      setTest(graded);
      setReviewTab('summary');
      await onRefresh();
      onNotify(`Submitted! Score ${graded.score}/${graded.maxScore}`, 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Submit failed.', 'red');
    } finally {
      setSubmitting(false);
    }
  };

  const handleJumpToAxis = (axis: RadarAxisDatum) => {
    if (!test) return;
    setIdx(pickAxisJumpIndex(axis, test.items));
    setReviewTab('questions');
  };

  const handleReviewWrongOrSkipped = () => {
    if (!test) return;
    const wrongIdx = test.items.findIndex((it) => it.correct === false);
    const skipIdx = test.items.findIndex((it) => it.correct !== true && !it.selfChecked);
    const targetIdx = wrongIdx !== -1 ? wrongIdx : skipIdx !== -1 ? skipIdx : 0;
    setIdx(targetIdx);
    setReviewTab('questions');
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
              <ActionButton size="sm" variant="primary" status="olive" disabled={submitting} onClick={() => setConfirmSubmitOpen(true)}>
                <Send size={12} /> {submitting ? 'Submitting…' : 'Submit'}
              </ActionButton>
            )}
            {isReview && (
              <>
                <div className="rpt-seg" role="tablist" aria-label="Review view">
                  <button
                    type="button"
                    role="tab"
                    className="rpt-seg-btn"
                    aria-selected={reviewTab === 'summary'}
                    aria-pressed={reviewTab === 'summary'}
                    onClick={() => setReviewTab('summary')}
                  >
                    Summary
                  </button>
                  <button
                    type="button"
                    role="tab"
                    className="rpt-seg-btn"
                    aria-selected={reviewTab === 'questions'}
                    aria-pressed={reviewTab === 'questions'}
                    onClick={() => setReviewTab('questions')}
                  >
                    Review Questions
                  </button>
                </div>
                {test.items.some((it) => it.correct === false) && (
                  <ActionButton
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setBulkError('');
                      setBulkListName('');
                      setBulkSaveOpen(true);
                    }}
                  >
                    <ListPlus size={12} aria-hidden="true" /> Save Wrong to List
                  </ActionButton>
                )}
                <ActionButton size="sm" variant="primary" onClick={() => void handleRetakeWrong()}>
                  <RotateCcw size={12} /> Retake Wrong / Skipped
                </ActionButton>
              </>
            )}
            <ActionButton size="sm" variant="ghost" onClick={() => { void flushAutosave(); onExit(); }}>
              <ArrowLeft size={12} /> Back
            </ActionButton>
          </div>
        }
      >
        {isReview ? (
          <div className="flex-col gap-2">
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
            {test.chapterCoverage && (
              <div className="font-mono-tech text-dim tabular-nums" style={{ fontSize: '11px' }}>
                Chapter coverage: {test.chapterCoverage.coveredChapters}/{test.chapterCoverage.totalChapters} chapters represented
                {test.chapterCoverage.coveredChapters < test.chapterCoverage.totalChapters && (
                  <>
                    {' '}({(() => {
                      const emptyCount = test.chapterCoverage.totalChapters - test.chapterCoverage.eligibleChapters;
                      const overflowCount = test.chapterCoverage.eligibleChapters - test.chapterCoverage.coveredChapters;
                      const parts: string[] = [];
                      if (emptyCount > 0) parts.push(`${emptyCount} with no matching Qs`);
                      if (overflowCount > 0) parts.push(`${overflowCount} omitted due to count`);
                      return parts.join(', ');
                    })()})
                  </>
                )}
              </div>
            )}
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

      {isReview && reviewTab === 'summary' ? (
        <SurfaceCard
          code="ACCURACY FINGERPRINT"
          title="Performance Breakdown"
          status="cobalt"
          headerRight={
            <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
              {test.items.some((it) => it.correct === false || (it.correct !== true && !it.selfChecked)) && (
                <ActionButton size="sm" variant="ghost" onClick={handleReviewWrongOrSkipped}>
                  Review Wrong / Skipped
                </ActionButton>
              )}
              <ActionButton size="sm" variant="primary" onClick={() => setReviewTab('questions')}>
                Review All Questions
              </ActionButton>
            </div>
          }
        >
          <AccuracyRadarChart
            items={test.items}
            subjects={subjects}
            onSelectAxis={handleJumpToAxis}
          />
        </SurfaceCard>
      ) : (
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
                    title="Temporary flag to revisit this question before submitting (does not save to permanent Bookmarks)"
                    aria-pressed={Boolean(current.markedForReview)}
                    onClick={() => updateCurrent({ markedForReview: !current.markedForReview })}
                  >
                    <Flag size={12} fill={current.markedForReview ? 'currentColor' : 'none'} />
                    Mark
                  </ActionButton>
                )}
                <ActionButton
                  size="sm"
                  variant="ghost"
                  aria-label={current.bookmarked ? 'Remove bookmark' : 'Bookmark question'}
                  title={current.bookmarked ? 'Remove from permanent Bookmarks' : 'Save to permanent Bookmarks'}
                  onClick={() => void toggleItemBookmark(current.questionId)}
                >
                  <Bookmark size={13} fill={current.bookmarked ? 'currentColor' : 'none'} />
                </ActionButton>
                <QuestionListsPopover
                  questionId={current.questionId}
                  bookmarked={Boolean(current.bookmarked)}
                  listIds={current.listIds ?? []}
                  lists={lists}
                  onToggleBookmark={() => toggleItemBookmark(current.questionId)}
                  onToggleList={(listId) => toggleItemInList(current.questionId, listId)}
                  onCreateListWithQuestion={(name) => handleCreateListWithQuestion(current.questionId, name)}
                />
              </div>
            }
          >
            <PdfQuestionCanvas
              key={current.questionId}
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
                      style={{ width: 'auto', height: '26px', padding: '0 8px', fontSize: '11px', lineHeight: '24px' }}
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
                        style={{ width: '92px', height: '26px', padding: '0 6px', fontSize: '11px', lineHeight: '24px' }}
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
                      style={{ width: '68px', height: '26px', padding: '0 6px', fontSize: '11px', lineHeight: '24px' }}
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
      )}

      <ConfirmModal
        open={confirmSubmitOpen}
        onClose={() => setConfirmSubmitOpen(false)}
        onConfirm={handleSubmit}
        title="Submit test?"
        confirmLabel="Submit Test"
        cancelLabel="Keep Going"
        busy={submitting}
        description={(() => {
          const answered = test.items.filter(hasResp).length;
          const marked = test.items.filter((it) => it.markedForReview).length;
          const unanswered = test.items.length - answered;
          return (
            <div className="flex-col gap-3">
              <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '12.5px' }}>
                Once submitted, your answers are scored and locked. You will land on your Summary &amp; Accuracy Fingerprint.
              </p>
              <div className="grid-3" style={{ gap: '8px' }}>
                <PanelFrame padding="sm">
                  <div className="section-label-muted" style={{ fontSize: '10.5px' }}>ANSWERED</div>
                  <div className="font-mono-tech text-olive tabular-nums" style={{ fontSize: '18px', fontWeight: 700 }}>
                    {answered}
                  </div>
                </PanelFrame>
                <PanelFrame padding="sm">
                  <div className="section-label-muted" style={{ fontSize: '10.5px' }}>MARKED</div>
                  <div className="font-mono-tech text-amber tabular-nums" style={{ fontSize: '18px', fontWeight: 700 }}>
                    {marked}
                  </div>
                </PanelFrame>
                <PanelFrame padding="sm">
                  <div className="section-label-muted" style={{ fontSize: '10.5px' }}>UNANSWERED</div>
                  <div className="font-mono-tech text-dim tabular-nums" style={{ fontSize: '18px', fontWeight: 700 }}>
                    {unanswered}
                  </div>
                </PanelFrame>
              </div>
            </div>
          );
        })()}
      />

      <Modal
        open={bulkSaveOpen}
        onClose={bulkBusy ? () => {} : () => setBulkSaveOpen(false)}
        code="REVIEW // BULK SAVE"
        title={`Save ${test.items.filter((it) => it.correct === false).length} wrong question(s) to list`}
        width="sm"
        footer={
          <div className="flex-row" style={{ justifyContent: 'flex-end', width: '100%' }}>
            <ActionButton size="sm" variant="ghost" onClick={() => setBulkSaveOpen(false)} disabled={bulkBusy}>
              Cancel
            </ActionButton>
          </div>
        }
      >
        <div className="flex-col gap-3">
          {lists.length > 0 && (
            <div className="flex-col gap-1" style={{ maxHeight: '220px', overflowY: 'auto' }}>
              {lists.map((list) => (
                <button
                  key={list.id}
                  type="button"
                  disabled={bulkBusy}
                  className="flex-between gap-2"
                  onClick={() => void saveWrongToList(list.id, list.name)}
                  style={{
                    width: '100%',
                    padding: '8px 10px',
                    borderRadius: '8px',
                    border: '1px solid var(--border-subtle)',
                    background: 'var(--bg-canvas)',
                    color: 'var(--text-primary)',
                    cursor: 'pointer',
                    fontSize: '12.5px',
                    textAlign: 'left',
                  }}
                >
                  <span>{list.name}</span>
                  <span className="font-mono-tech text-dim tabular-nums" style={{ fontSize: '11px' }}>
                    {list.questionCount}
                  </span>
                </button>
              ))}
            </div>
          )}

          <form onSubmit={(e) => void handleCreateAndSaveWrong(e)} className="flex-col gap-1">
            <div className="flex-row gap-2" style={{ alignItems: 'center' }}>
              <div className="flex-1">
                <FieldInput
                  placeholder="Or create new list…"
                  aria-label="New list name for wrong questions"
                  maxLength={60}
                  value={bulkListName}
                  onChange={(e) => {
                    setBulkListName(e.target.value);
                    if (bulkError) setBulkError('');
                  }}
                />
              </div>
              <ActionButton type="submit" size="sm" variant="primary" disabled={bulkBusy || !bulkListName.trim()}>
                <Plus size={12} aria-hidden="true" /> Save
              </ActionButton>
            </div>
            {bulkError && (
              <span className="text-red" style={{ fontSize: '11.5px' }}>
                {bulkError}
              </span>
            )}
          </form>
        </div>
      </Modal>
    </div>
  );
};
