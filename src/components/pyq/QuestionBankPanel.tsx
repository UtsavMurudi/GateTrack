import React, { useCallback, useEffect, useRef, useState } from 'react';
import type {
  PyqDifficulty,
  PyqListSummary,
  PyqQuestion,
  PyqQuestionRecord,
  PyqQuestionType,
  PyqStatusResponse,
  Subject,
} from '@shared/types';
import { getAnswerKeyInputHint, inferQuestionTypeFromAnswerKey } from '@shared/services/pyqShared';
import { api } from '@/utils/api';
import { ActionButton, FieldInput, InfoTip, PanelFrame, SurfaceCard } from '../ui';
import { PdfQuestionCanvas } from './PdfQuestionCanvas';
import { QuestionLinksBar } from './QuestionLinksBar';
import { TopicMappingModal } from './TopicMappingModal';
import { YearMultiSelect } from './YearMultiSelect';
import { QuestionListsPopover } from './QuestionListsPopover';
import { SavedListsDropdown } from './SavedListsDropdown';
import { ManageListsModal } from './ManageListsModal';
import { PracticeListModal, type PracticeListTarget } from './PracticeListModal';
import { Bookmark, Check, Edit3, Layers, Play, Search, Settings2, X } from 'lucide-react';

interface BankItem extends PyqQuestion {
  overridden?: boolean;
  difficultyOverridden?: boolean;
  subjectId?: string;
  chapterId?: string;
  bookmarked?: boolean;
  listIds?: string[];
  record: PyqQuestionRecord | null;
}

interface TagMetaSummary {
  difficulties: Record<PyqDifficulty, number>;
  descriptiveCount: number;
  years?: number[];
}

const PAGE_SIZE = 15;

export interface QuestionBankPanelProps {
  subjects: Subject[];
  initialSubjectId?: string;
  initialChapterId?: string;
  initialSearch?: string;
  onLaunchTest?: (testId: string) => void;
  onRefresh: () => Promise<void>;
  onNotify: (message: string, tone?: 'olive' | 'amber' | 'cobalt' | 'red') => void;
}

export const QuestionBankPanel: React.FC<QuestionBankPanelProps> = ({
  subjects,
  initialSubjectId,
  initialChapterId,
  initialSearch,
  onLaunchTest,
  onRefresh,
  onNotify,
}) => {
  const [subjectId, setSubjectId] = useState(initialSubjectId ?? '');
  const [chapterId, setChapterId] = useState(initialChapterId ?? '');
  const [qType, setQType] = useState('');
  const [status, setStatus] = useState('');
  const [exam, setExam] = useState('');
  const [selectedYears, setSelectedYears] = useState<number[]>([]);
  const [difficultyFilter, setDifficultyFilter] = useState('');
  const [tagFilter, setTagFilter] = useState('');
  const [includeDescriptive, setIncludeDescriptive] = useState(false);
  const [tagMeta, setTagMeta] = useState<TagMetaSummary | null>(null);
  const [search, setSearch] = useState(initialSearch ?? '');
  const [onlyKeyed, setOnlyKeyed] = useState(false);
  const [activeListFilter, setActiveListFilter] = useState('');
  const [lists, setLists] = useState<PyqListSummary[]>([]);
  const [bookmarkCount, setBookmarkCount] = useState(0);
  const [manageListsOpen, setManageListsOpen] = useState(false);
  const [practiceTarget, setPracticeTarget] = useState<PracticeListTarget | null>(null);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [items, setItems] = useState<BankItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [draftResponses, setDraftResponses] = useState<Record<string, string | string[]>>({});
  const [overrideDrafts, setOverrideDrafts] = useState<Record<string, string>>({});
  const [overrideTypes, setOverrideTypes] = useState<Record<string, PyqQuestionType>>({});
  const [overrideMarks, setOverrideMarks] = useState<Record<string, 1 | 2>>({});
  const [editingKeyIds, setEditingKeyIds] = useState<Set<string>>(() => new Set());
  const [revealedIds, setRevealedIds] = useState<Set<string>>(() => new Set());
  const [mappingOpen, setMappingOpen] = useState(false);
  const requestSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setRevealedIds(new Set());
  }, [subjectId, chapterId, qType, status, exam, selectedYears, difficultyFilter, tagFilter, includeDescriptive, search, onlyKeyed, activeListFilter, page]);

  useEffect(() => {
    if (initialSubjectId !== undefined) setSubjectId(initialSubjectId);
    if (initialChapterId !== undefined) setChapterId(initialChapterId);
    if (initialSearch !== undefined) setSearch(initialSearch);
    setPage(1);
  }, [initialSubjectId, initialChapterId, initialSearch]);

  const loadQuestions = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++requestSeqRef.current;
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (subjectId) params.set('subjectId', subjectId);
      if (chapterId) params.set('chapterId', chapterId);
      if (qType) params.set('type', qType);
      if (status) params.set('status', status);
      if (exam) params.set('exam', exam);
      if (selectedYears.length > 0) params.set('years', selectedYears.join(','));
      if (difficultyFilter) params.set('difficulty', difficultyFilter);
      if (tagFilter) params.set('tag', tagFilter);
      if (includeDescriptive) params.set('includeDescriptive', '1');
      if (search.trim()) params.set('search', search.trim());
      if (onlyKeyed) params.set('onlyKeyed', '1');
      if (activeListFilter === 'bookmarked') params.set('bookmarked', '1');
      else if (activeListFilter) params.set('listId', activeListFilter);
      params.set('page', String(page));
      params.set('pageSize', String(PAGE_SIZE));

      const res = await api.get<{ total: number; items: BankItem[] }>(`/pyq/questions?${params.toString()}`, {
        signal: controller.signal,
      });
      if (controller.signal.aborted || seq !== requestSeqRef.current) return;
      setTotal(res.total);
      setItems(res.items);
    } catch (err) {
      if (controller.signal.aborted || seq !== requestSeqRef.current) return;
      onNotify(err instanceof Error ? err.message : 'Failed loading PYQ bank.', 'red');
    } finally {
      if (!controller.signal.aborted && seq === requestSeqRef.current) {
        setLoading(false);
      }
    }
  }, [subjectId, chapterId, qType, status, exam, selectedYears, difficultyFilter, tagFilter, includeDescriptive, search, onlyKeyed, activeListFilter, page, onNotify]);

  const loadListMeta = useCallback(async () => {
    try {
      const [listRes, statusRes] = await Promise.all([
        api.get<{ lists: PyqListSummary[] }>('/pyq/lists'),
        api.get<PyqStatusResponse>('/pyq/status'),
      ]);
      setLists(listRes.lists ?? []);
      setBookmarkCount(statusRes.bookmarkCount ?? 0);
    } catch {
      // ignore if index missing
    }
  }, []);

  useEffect(() => {
    void loadQuestions();
    return () => {
      abortRef.current?.abort();
    };
  }, [loadQuestions]);

  useEffect(() => {
    if (loading) return;
    const maxPage = Math.max(1, Math.ceil(total / PAGE_SIZE));
    if (page > maxPage) setPage(maxPage);
  }, [loading, total, page]);

  useEffect(() => {
    void loadListMeta();
  }, [loadListMeta]);

  useEffect(() => {
    void api
      .get<TagMetaSummary>('/pyq/tags')
      .then((res) => setTagMeta(res))
      .catch(() => {});
  }, []);

  const selectedSubj = subjects.find((s) => s.id === subjectId);
  const activeCustomList =
    activeListFilter && activeListFilter !== 'bookmarked'
      ? lists.find((l) => l.id === activeListFilter) ?? null
      : null;

  const toggleBookmark = async (id: string) => {
    try {
      const res = await api.post<{ bookmarked: boolean }>(`/pyq/questions/${encodeURIComponent(id)}/bookmark`, {});
      setBookmarkCount((prev) => Math.max(0, prev + (res.bookmarked ? 1 : -1)));
      if (activeListFilter === 'bookmarked' && !res.bookmarked) {
        setItems((prev) => prev.filter((it) => it.id !== id));
        setTotal((prev) => Math.max(0, prev - 1));
      } else {
        setItems((prev) => prev.map((it) => (it.id === id ? { ...it, bookmarked: res.bookmarked } : it)));
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Bookmark update failed.', 'red');
    }
  };

  const toggleQuestionInList = async (questionId: string, listId: string) => {
    try {
      const res = await api.post<{
        listId: string;
        questionId: string;
        inList: boolean;
        lists: PyqListSummary[];
      }>(`/pyq/lists/${encodeURIComponent(listId)}/questions/${encodeURIComponent(questionId)}`, {});
      setLists(res.lists);
      if (activeListFilter === listId && !res.inList) {
        setItems((prev) => prev.filter((it) => it.id !== questionId));
        setTotal((prev) => Math.max(0, prev - 1));
      } else {
        setItems((prev) =>
          prev.map((it) => {
            if (it.id !== questionId) return it;
            const cur = it.listIds ?? [];
            const next = res.inList
              ? [...new Set([...cur, listId])]
              : cur.filter((x) => x !== listId);
            return { ...it, listIds: next };
          }),
        );
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed updating list.', 'red');
    }
  };

  const handleCreateList = async (name: string): Promise<boolean> => {
    const res = await api.post<{ list: { id: string; name: string }; lists: PyqListSummary[] }>('/pyq/lists', { name });
    setLists(res.lists);
    onNotify(`Created list "${res.list.name}".`, 'olive');
    return true;
  };

  const handleCreateListWithQuestion = async (questionId: string, name: string): Promise<boolean> => {
    const created = await api.post<{ list: { id: string; name: string }; lists: PyqListSummary[] }>('/pyq/lists', { name });
    setLists(created.lists);
    const added = await api.post<{ lists: PyqListSummary[] }>(
      `/pyq/lists/${encodeURIComponent(created.list.id)}/questions/${encodeURIComponent(questionId)}`,
      { member: true },
    );
    setLists(added.lists);
    setItems((prev) =>
      prev.map((it) =>
        it.id === questionId
          ? { ...it, listIds: [...new Set([...(it.listIds ?? []), created.list.id])] }
          : it,
      ),
    );
    onNotify(`Saved to new list "${created.list.name}".`, 'olive');
    return true;
  };

  const handleRenameList = async (listId: string, name: string): Promise<boolean> => {
    const res = await api.patch<{ list: { id: string; name: string }; lists: PyqListSummary[] }>(
      `/pyq/lists/${encodeURIComponent(listId)}`,
      { name },
    );
    setLists(res.lists);
    onNotify(`Renamed list to "${res.list.name}".`, 'olive');
    return true;
  };

  const handleDeleteList = async (listId: string): Promise<boolean> => {
    try {
      const res = await api.delete<{ ok: boolean; lists: PyqListSummary[] }>(
        `/pyq/lists/${encodeURIComponent(listId)}`,
      );
      setLists(res.lists);
      setItems((prev) =>
        prev.map((it) => ({
          ...it,
          listIds: (it.listIds ?? []).filter((id) => id !== listId),
        })),
      );
      if (activeListFilter === listId) {
        setActiveListFilter('');
        setPage(1);
      }
      onNotify('Deleted custom list.', 'cobalt');
      return true;
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed deleting list.', 'red');
      return false;
    }
  };

  const checkAnswer = async (item: BankItem) => {
    const resp = draftResponses[item.id];
    if (resp === undefined || (Array.isArray(resp) ? resp.length === 0 : !resp.trim())) {
      onNotify('Enter or select an answer first.', 'amber');
      return;
    }
    try {
      const res = await api.post<{
        record: PyqQuestionRecord;
        answerKey?: string;
        overridden: boolean;
      }>(`/pyq/questions/${encodeURIComponent(item.id)}/attempt`, {
        response: resp,
        mode: 'bank',
      });
      setItems((prev) =>
        prev.map((it) =>
          it.id === item.id
            ? {
                ...it,
                record: res.record,
                ...(res.answerKey !== undefined ? { answerKey: res.answerKey } : {}),
                overridden: res.overridden,
              }
            : it,
        ),
      );
      setDraftResponses((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
      setRevealedIds((prev) => {
        const next = new Set(prev);
        next.add(item.id);
        return next;
      });
      void onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed saving attempt.', 'red');
    }
  };

  const saveKeyOverride = async (item: BankItem) => {
    const key = (overrideDrafts[item.id] ?? '').trim();
    if (!key) return;
    const chosenType =
      overrideTypes[item.id] ??
      (item.questionType === 'UNKNOWN'
        ? inferQuestionTypeFromAnswerKey(key, 'MCQ')
        : item.questionType);
    const chosenMarks = overrideMarks[item.id] ?? item.marks;
    try {
      await api.put(`/pyq/questions/${encodeURIComponent(item.id)}/answer-override`, {
        answerKey: key,
        questionType: chosenType,
        marks: chosenMarks,
      });
      setOverrideDrafts((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
      setEditingKeyIds((prev) => {
        const next = new Set(prev);
        next.delete(item.id);
        return next;
      });
      const updated = await api.get<BankItem>(`/pyq/questions/${encodeURIComponent(item.id)}`);
      setItems((prev) => prev.map((it) => (it.id === item.id ? updated : it)));
      void onRefresh();
      onNotify('Saved verified key and regraded history.', 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed saving key.', 'red');
    }
  };

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="flex-col gap-3">
      <SurfaceCard
        code="QUESTION BANK // LOCAL-FIRST"
        title={`Browse PYQs (${total})`}
        status="cobalt"
        headerRight={
          <div className="flex-row gap-1" style={{ alignItems: 'center' }}>
            <ActionButton
              size="sm"
              variant="ghost"
              onClick={() => setMappingOpen(true)}
            >
              <Layers size={12} /> Topic Mapping
            </ActionButton>
            <InfoTip
              align="end"
              label="About Topic Mapping"
              text="Map PDF outline topics to your curriculum subjects and chapters."
            />
          </div>
        }
      >
        <div className="grid-3" style={{ gap: '10px' }}>
          <select
            className="field-select"
            aria-label="Filter by subject"
            value={subjectId}
            onChange={(e) => {
              setSubjectId(e.target.value);
              setChapterId('');
              setPage(1);
            }}
          >
            <option value="">All subjects</option>
            {subjects.map((s) => (
              <option key={s.id} value={s.id}>
                {s.code} · {s.name}
              </option>
            ))}
          </select>

          <select
            className="field-select"
            aria-label="Filter by chapter"
            value={chapterId}
            disabled={!selectedSubj}
            onChange={(e) => {
              setChapterId(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All chapters</option>
            {(selectedSubj?.chapters ?? []).map((ch) => (
              <option key={ch.id} value={ch.id}>
                {ch.title}
              </option>
            ))}
          </select>

          <select
            className="field-select"
            aria-label="Filter by exam"
            value={exam}
            onChange={(e) => {
              setExam(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All exams (CSE/IT/DA/GA)</option>
            <option value="GATE CSE">GATE CSE</option>
            <option value="GATE IT">GATE IT</option>
            <option value="GATE DA">GATE DA</option>
            <option value="GATE GA">GATE GA</option>
            <option value="OTHER_GA">Other branches GA</option>
          </select>
        </div>

        <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
          <div className="flex-1" style={{ minWidth: '180px' }}>
            <FieldInput
              placeholder="Search topic, year, ID, text…"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
          </div>
          <YearMultiSelect
            availableYears={tagMeta?.years ?? []}
            selectedYears={selectedYears}
            ariaLabel="Filter by years"
            onChange={(next) => {
              setSelectedYears(next);
              setPage(1);
            }}
          />
          <select
            className="field-select"
            aria-label="Filter by question type"
            style={{ width: '130px' }}
            value={qType}
            onChange={(e) => {
              setQType(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All types</option>
            <option value="MCQ">MCQ</option>
            <option value="MSQ">MSQ</option>
            <option value="NAT">NAT</option>
            <option value="UNKNOWN">Self-Check</option>
          </select>
          <select
            className="field-select"
            aria-label="Filter by status"
            style={{ width: '140px' }}
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All status</option>
            <option value="unsolved">Unsolved</option>
            <option value="solved">Solved</option>
            <option value="wrong">Wrong</option>
            <option value="self_check">Self-Check</option>
          </select>
          <span className="flex-row gap-1" style={{ alignItems: 'center' }}>
            <button
              type="button"
              className="declutter-chip"
              aria-pressed={onlyKeyed}
              onClick={() => {
                setOnlyKeyed((v) => !v);
                setPage(1);
              }}
            >
              {onlyKeyed && <Check size={11} />} Keyed only
            </button>
            <InfoTip
              label="About Keyed only"
              text="Hide unkeyed questions that lack an extracted or verified answer key."
            />
          </span>
          <SavedListsDropdown
            value={activeListFilter}
            bookmarkCount={bookmarkCount}
            lists={lists}
            onChange={(next) => {
              setActiveListFilter(next);
              setPage(1);
            }}
            onOpenManage={() => setManageListsOpen(true)}
          />
          <span className="flex-row gap-1" style={{ alignItems: 'center' }}>
            <button
              type="button"
              className="declutter-chip"
              aria-pressed={includeDescriptive}
              onClick={() => {
                setIncludeDescriptive((v) => !v);
                setPage(1);
              }}
            >
              {includeDescriptive && <Check size={11} />} Descriptive
              {tagMeta ? ` (${tagMeta.descriptiveCount})` : ''}
            </button>
            <InfoTip
              label="About Descriptive filter"
              text="Include older subjective/essay GATE questions (1987–2002) alongside objective PYQs."
            />
          </span>
        </div>

        <div className="flex-row gap-1 flex-wrap" style={{ alignItems: 'center' }}>
          <span className="section-label-muted" style={{ fontSize: '11px', marginRight: '4px' }}>
            DIFFICULTY:
          </span>
          {(['', 'easy', 'normal', 'difficult', 'untagged'] as const).map((lvl) => {
            const label = lvl === '' ? 'All' : lvl[0].toUpperCase() + lvl.slice(1);
            const cnt = lvl && tagMeta ? ` (${tagMeta.difficulties[lvl]})` : '';
            return lvl === 'untagged' ? (
              <span key={lvl} className="flex-row gap-1" style={{ alignItems: 'center' }}>
                <button
                  type="button"
                  className="declutter-chip tabular-nums"
                  aria-pressed={difficultyFilter === lvl}
                  onClick={() => {
                    setDifficultyFilter(lvl);
                    setPage(1);
                  }}
                >
                  {label}{cnt}
                </button>
                <InfoTip
                  label="About Untagged difficulty"
                  text="Questions with no difficulty tag in the source PDF."
                />
              </span>
            ) : (
              <button
                key={lvl || 'all'}
                type="button"
                className="declutter-chip tabular-nums"
                aria-pressed={difficultyFilter === lvl}
                onClick={() => {
                  setDifficultyFilter(lvl);
                  setPage(1);
                }}
              >
                {label}{cnt}
              </button>
            );
          })}
          {tagFilter && (
            <button
              type="button"
              className="badge badge-cobalt"
              style={{ cursor: 'pointer', border: 'none' }}
              onClick={() => {
                setTagFilter('');
                setPage(1);
              }}
            >
              Tag: #{tagFilter} ×
            </button>
          )}
        </div>
      </SurfaceCard>

      {activeListFilter && (
        <PanelFrame padding="sm">
          <div className="flex-between flex-wrap gap-2" style={{ alignItems: 'center' }}>
            <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
              <span className="font-mono-tech text-bright" style={{ fontSize: '12.5px', fontWeight: 700 }}>
                {activeListFilter === 'bookmarked'
                  ? 'Bookmarked'
                  : activeCustomList?.name ?? 'Custom List'}
              </span>
              <span className="badge badge-neutral tabular-nums">
                {activeListFilter === 'bookmarked'
                  ? `${bookmarkCount} saved`
                  : activeCustomList
                    ? `${activeCustomList.solvedCount} / ${activeCustomList.questionCount} solved`
                    : `${total} shown`}
              </span>
              {activeCustomList && (
                <span className="font-mono-tech text-dim" style={{ fontSize: '11px' }}>
                  Newest-added first
                </span>
              )}
            </div>
            <div className="flex-row gap-1 flex-wrap" style={{ alignItems: 'center' }}>
              {onLaunchTest &&
                (activeListFilter === 'bookmarked' ? bookmarkCount > 0 : (activeCustomList?.questionCount ?? 0) > 0) && (
                  <ActionButton
                    size="sm"
                    variant="primary"
                    onClick={() =>
                      setPracticeTarget(
                        activeListFilter === 'bookmarked'
                          ? { kind: 'bookmarked', name: 'Bookmarked', totalCount: bookmarkCount }
                          : {
                              kind: 'list',
                              id: activeCustomList!.id,
                              name: activeCustomList!.name,
                              totalCount: activeCustomList!.questionCount,
                            },
                      )
                    }
                  >
                    <Play size={11} aria-hidden="true" /> Practice as Test
                  </ActionButton>
                )}
              {activeCustomList && (
                <ActionButton
                  size="sm"
                  variant="ghost"
                  onClick={() => setManageListsOpen(true)}
                >
                  <Settings2 size={11} aria-hidden="true" /> Manage
                </ActionButton>
              )}
              <ActionButton
                size="sm"
                variant="ghost"
                onClick={() => {
                  setActiveListFilter('');
                  setPage(1);
                }}
              >
                <X size={11} aria-hidden="true" /> Clear
              </ActionButton>
            </div>
          </div>
        </PanelFrame>
      )}

      {loading ? (
        <PanelFrame padding="md">
          <span className="font-mono-tech text-dim" style={{ fontSize: '12px' }}>
            Loading questions…
          </span>
        </PanelFrame>
      ) : items.length === 0 ? (
        <PanelFrame padding="md" className="ui-empty-state">
          <Search size={18} className="text-dim" />
          <span className="font-mono-tech text-muted" style={{ fontSize: '12px' }}>
            No questions match these filters. Fetch &amp; index official PDFs in Settings → PYQ Library.
          </span>
        </PanelFrame>
      ) : (
        <div className="flex-col gap-3">
          {items.map((item) => {
            const draft = draftResponses[item.id];
            const solved = item.record?.solved;
            const correct = item.record?.latestCorrect;
            const revealed = revealedIds.has(item.id);
            return (
              <SurfaceCard
                key={item.id}
                code={`${item.exam}${item.examYear ? ` ${item.examYear}` : ''}${item.examSet ? ` · ${item.examSet}` : ''}`}
                title={`${item.subjectHint} · ${item.topicHint}`}
                status={
                  revealed
                    ? correct === true
                      ? 'olive'
                      : correct === false
                        ? 'red'
                        : 'amber'
                    : 'cobalt'
                }
                headerRight={
                  <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
                    {item.isDescriptive && (
                      <span className="badge badge-amber">
                        DESCRIPTIVE
                        <InfoTip
                          align="end"
                          label="About Descriptive badge"
                          text="Subjective/essay question from an older GATE paper (no MCQ/MSQ/NAT key)."
                        />
                      </span>
                    )}
                    {item.difficulty && item.difficulty !== 'untagged' && (
                      <span
                        className={`badge ${
                          item.difficulty === 'easy'
                            ? 'badge-olive'
                            : item.difficulty === 'difficult'
                              ? 'badge-red'
                              : 'badge-neutral'
                        }`}
                      >
                        {item.difficulty.toUpperCase()}
                      </span>
                    )}
                    <span className="badge badge-neutral">
                      {item.questionType === 'UNKNOWN' ? (
                        <>
                          SELF-CHECK
                          <InfoTip
                            align="end"
                            label="About Self-Check"
                            text="No answer key in PDF — grade yourself or save a verified key below."
                          />
                        </>
                      ) : (
                        item.questionType
                      )}
                    </span>
                    <span className="badge badge-cobalt tabular-nums">{item.marks}M</span>
                    <ActionButton
                      size="sm"
                      variant="ghost"
                      aria-label={item.bookmarked ? 'Remove bookmark' : 'Bookmark question'}
                      onClick={() => void toggleBookmark(item.id)}
                    >
                      <Bookmark size={13} fill={item.bookmarked ? 'currentColor' : 'none'} />
                    </ActionButton>
                    <QuestionListsPopover
                      questionId={item.id}
                      bookmarked={Boolean(item.bookmarked)}
                      listIds={item.listIds ?? []}
                      lists={lists}
                      onToggleBookmark={() => toggleBookmark(item.id)}
                      onToggleList={(listId) => toggleQuestionInList(item.id, listId)}
                      onCreateListWithQuestion={(name) => handleCreateListWithQuestion(item.id, name)}
                    />
                  </div>
                }
              >
                <PdfQuestionCanvas
                  segments={item.segments}
                  previewText={item.previewText}
                  croppedHeightWarning={item.croppedHeightWarning}
                  lazy
                  label={item.id}
                />

                <div className="flex-between flex-wrap gap-2" style={{ alignItems: 'center' }}>
                  <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
                    {item.questionType === 'MSQ' ? (
                      ['A', 'B', 'C', 'D'].map((opt) => {
                        const arr = Array.isArray(draft) ? draft : [];
                        const active = arr.includes(opt);
                        return (
                          <button
                            key={opt}
                            type="button"
                            className="declutter-chip"
                            aria-pressed={active}
                            onClick={() =>
                              setDraftResponses((prev) => {
                                const cur = Array.isArray(prev[item.id]) ? (prev[item.id] as string[]) : [];
                                return {
                                  ...prev,
                                  [item.id]: cur.includes(opt) ? cur.filter((x) => x !== opt) : [...cur, opt],
                                };
                              })
                            }
                          >
                            {opt}
                          </button>
                        );
                      })
                    ) : item.questionType === 'NAT' ? (
                      <input
                        className="field-input tabular-nums"
                        style={{ width: '130px', padding: '5px 8px' }}
                        placeholder="Numeric answer"
                        value={typeof draft === 'string' ? draft : ''}
                        onChange={(e) => setDraftResponses((prev) => ({ ...prev, [item.id]: e.target.value }))}
                      />
                    ) : (
                      ['A', 'B', 'C', 'D'].map((opt) => (
                        <button
                          key={opt}
                          type="button"
                          className="declutter-chip"
                          aria-pressed={draft === opt}
                          onClick={() => setDraftResponses((prev) => ({ ...prev, [item.id]: opt }))}
                        >
                          {opt}
                        </button>
                      ))
                    )}
                    <span className="flex-row gap-1" style={{ alignItems: 'center' }}>
                      <ActionButton
                        size="sm"
                        variant="primary"
                        onClick={() => void checkAnswer(item)}
                      >
                        Check
                      </ActionButton>
                      <InfoTip
                        label="About Check"
                        text="Grades your selection, then clears it so revisits stay spoiler-free."
                      />
                    </span>
                    {solved && revealed ? (
                      <span
                        className={`badge ${
                          correct === true ? 'badge-olive' : correct === false ? 'badge-red' : 'badge-amber'
                        }`}
                      >
                        {correct === true
                          ? `Correct (${item.answerKey})`
                          : correct === false
                            ? `Wrong · Key: ${item.answerKey}`
                            : 'Self-Check saved'}
                      </span>
                    ) : solved ? (
                      <span className="badge badge-neutral">
                        Attempted
                        <InfoTip
                          label="About Attempted"
                          text="Attempted previously — the answer key stays hidden until you check again."
                        />
                      </span>
                    ) : null}
                  </div>
                  <QuestionLinksBar links={revealed ? item.links : item.links.filter((l) => l.kind !== 'answer')} />
                </div>

                {item.tags && item.tags.length > 0 && (
                  <div className="flex-row gap-1 flex-wrap" style={{ alignItems: 'center' }}>
                    {item.tags
                      .filter((t) => !/^(one-mark|two-marks|easy|normal|difficult|descriptive)$/i.test(t))
                      .slice(0, 8)
                      .map((t) => (
                        <button
                          key={t}
                          type="button"
                          className="badge badge-neutral"
                          style={{ cursor: 'pointer', fontSize: '11px', border: 'none' }}
                          onClick={() => {
                            setTagFilter(t);
                            setPage(1);
                          }}
                        >
                          #{t}
                        </button>
                      ))}
                  </div>
                )}

                {!item.hasKey || editingKeyIds.has(item.id) ? (() => {
                  const selectedOverrideType =
                    overrideTypes[item.id] ??
                    (item.questionType === 'UNKNOWN'
                      ? inferQuestionTypeFromAnswerKey(overrideDrafts[item.id] ?? '', 'MCQ')
                      : item.questionType);
                  const keyHint = getAnswerKeyInputHint(selectedOverrideType);
                  return (
                    <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center', paddingTop: '8px', borderTop: '1px solid var(--border-subtle)' }}>
                      <span className="font-mono-tech text-dim" style={{ fontSize: '11px' }}>
                        {item.hasKey ? 'Edit verified key:' : 'Unkeyed PDF item — save verified key:'}
                      </span>
                      <input
                        className="field-input"
                        style={{ width: '135px', padding: '4px 8px', fontSize: '11.5px' }}
                        placeholder={keyHint.placeholder}
                        aria-label={keyHint.ariaLabel}
                        spellCheck={false}
                        value={overrideDrafts[item.id] ?? (item.hasKey ? (item.answerKey ?? '') : '')}
                        onChange={(e) => {
                          const val = e.target.value;
                          setOverrideDrafts((prev) => ({ ...prev, [item.id]: val }));
                        }}
                      />
                      <select
                        className="field-select"
                        aria-label="Key override question type"
                        style={{ width: '92px', padding: '4px 6px', fontSize: '11px' }}
                        value={selectedOverrideType}
                        onChange={(e) =>
                          setOverrideTypes((prev) => ({ ...prev, [item.id]: e.target.value as PyqQuestionType }))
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
                        value={String(overrideMarks[item.id] ?? item.marks)}
                        onChange={(e) =>
                          setOverrideMarks((prev) => ({ ...prev, [item.id]: Number(e.target.value) === 2 ? 2 : 1 }))
                        }
                      >
                        <option value="1">1M</option>
                        <option value="2">2M</option>
                      </select>
                      <ActionButton size="sm" variant="primary" onClick={() => void saveKeyOverride(item)}>
                        Save Key
                      </ActionButton>
                      {item.hasKey && (
                        <ActionButton
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            setEditingKeyIds((prev) => {
                              const next = new Set(prev);
                              next.delete(item.id);
                              return next;
                            })
                          }
                        >
                          Cancel
                        </ActionButton>
                      )}
                    </div>
                  );
                })() : (
                  <div className="flex-row gap-1" style={{ justifyContent: 'flex-end', alignItems: 'center', paddingTop: '6px', borderTop: '1px solid var(--border-subtle)' }}>
                    <ActionButton
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setOverrideDrafts((prev) => ({ ...prev, [item.id]: item.answerKey ?? '' }));
                        setOverrideTypes((prev) => ({
                          ...prev,
                          [item.id]: item.questionType === 'UNKNOWN' ? 'MCQ' : item.questionType,
                        }));
                        setOverrideMarks((prev) => ({ ...prev, [item.id]: item.marks }));
                        setEditingKeyIds((prev) => {
                          const next = new Set(prev);
                          next.add(item.id);
                          return next;
                        });
                      }}
                    >
                      <Edit3 size={11} /> Edit Key
                    </ActionButton>
                    <InfoTip
                      align="end"
                      label="About Edit Key"
                      text="Override the extracted answer key, question type, or marks — regrades attempt history."
                    />
                  </div>
                )}
              </SurfaceCard>
            );
          })}
        </div>
      )}

      {totalPages > 1 && (
        <div className="flex-between">
          <span className="font-mono-tech text-dim tabular-nums" style={{ fontSize: '11px' }}>
            Page {page} of {totalPages} · {total} questions
          </span>
          <div className="flex-row gap-2">
            <ActionButton size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
              Prev
            </ActionButton>
            <ActionButton size="sm" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>
              Next
            </ActionButton>
          </div>
        </div>
      )}

      <TopicMappingModal
        open={mappingOpen}
        subjects={subjects}
        onClose={() => setMappingOpen(false)}
        onSaved={async () => {
          await Promise.all([loadQuestions(), onRefresh()]);
        }}
        onNotify={onNotify}
      />

      <ManageListsModal
        open={manageListsOpen}
        lists={lists}
        onClose={() => setManageListsOpen(false)}
        onCreate={handleCreateList}
        onRename={handleRenameList}
        onDelete={handleDeleteList}
        onViewList={(listId) => {
          setActiveListFilter(listId);
          setPage(1);
        }}
        onPracticeList={
          onLaunchTest
            ? (list) =>
                setPracticeTarget({
                  kind: 'list',
                  id: list.id,
                  name: list.name,
                  totalCount: list.questionCount,
                })
            : undefined
        }
      />

      {onLaunchTest && (
        <PracticeListModal
          target={practiceTarget}
          onClose={() => setPracticeTarget(null)}
          onLaunchTest={onLaunchTest}
          onNotify={onNotify}
        />
      )}
    </div>
  );
};
