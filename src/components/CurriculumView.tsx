import React, { useEffect, useMemo, useState } from 'react';
import type {
  Chapter,
  DppItem,
  GateGrindProgressSnapshot,
  OverallMasterySummary,
  PlannedTest,
  SourceKind,
  Subject,
  SubjectPyqStat,
} from '@shared/types';
import { readBoolPref, readStringPref, writeBoolPref, writeStringPref } from '@/utils/theme';
import { api } from '@/utils/api';
import {
  ConfirmModal,
  FieldInput,
  SurfaceCard,
  PanelFrame,
  StatusDot,
  ActionButton,
  ProgressRing,
} from './ui';
import { listsForSubject } from '@/utils/gategrind';
import { SubjectRail, formatHoursInput } from './curriculum/SubjectRail';
import { ChaptersPanel } from './curriculum/ChaptersPanel';
import { DppsPanel, type DppEditDraft } from './curriculum/DppsPanel';
import { PlannedTestsPanel, type TestEditDraft } from './curriculum/PlannedTestsPanel';
import { TargetHoursPanel } from './curriculum/TargetHoursPanel';
import {
  Check,
  Clock,
  ExternalLink,
  Save,
  Trash2,
} from 'lucide-react';

interface SourceDraft {
  kind: SourceKind;
  facultyName: string;
  programLabel: string;
  sourceUrl: string;
}

export interface CurriculumViewProps {
  subjects: Subject[];
  mastery: OverallMasterySummary;
  activeSubjectIds: string[];
  gateGrindSnapshot?: GateGrindProgressSnapshot;
  onPracticeChapter?: (subjectId: string, chapterId: string) => void;
  onRefresh: () => Promise<void>;
  onNotify: (message: string, tone?: 'olive' | 'amber' | 'cobalt' | 'red') => void;
}

export const CurriculumView: React.FC<CurriculumViewProps> = ({
  subjects,
  mastery,
  activeSubjectIds,
  gateGrindSnapshot,
  onPracticeChapter,
  onRefresh,
  onNotify,
}) => {
  const [pyqStats, setPyqStats] = useState<Record<string, SubjectPyqStat>>({});

  useEffect(() => {
    let cancelled = false;
    void api
      .get<{ stats: Record<string, SubjectPyqStat> }>('/pyq/curriculum-stats')
      .then((res) => {
        if (!cancelled) setPyqStats(res.stats ?? {});
      })
      .catch(() => {
        // ignore offline stats fetch errors
      });
    return () => {
      cancelled = true;
    };
  }, [subjects]);
  const activeOrder = useMemo(
    () => new Map(activeSubjectIds.map((id, idx) => [id, idx])),
    [activeSubjectIds]
  );

  const sortedSubjects = useMemo(() => {
    return [...subjects].sort((a, b) => {
      const ai = activeOrder.get(a.id);
      const bi = activeOrder.get(b.id);
      if (ai !== undefined && bi !== undefined) return ai - bi;
      if (ai !== undefined) return -1;
      if (bi !== undefined) return 1;
      return a.order - b.order;
    });
  }, [subjects, activeOrder]);

  const [selectedId, setSelectedId] = useState<string>(() => {
    const saved = readStringPref('gcc-selected-subject');
    if (saved && sortedSubjects.some((s) => s.id === saved)) return saved;
    return sortedSubjects[0]?.id ?? '';
  });
  const userPickedSubjectRef = React.useRef(false);
  const [savedFlashId, setSavedFlashId] = useState<string | null>(null);
  const [confirmState, setConfirmState] = useState<{
    title: string;
    description: React.ReactNode;
    confirmLabel: string;
    danger?: boolean;
    onConfirm: () => Promise<void>;
  } | null>(null);
  const [newSubjectName, setNewSubjectName] = useState('');
  const [newSubjectCode, setNewSubjectCode] = useState('');
  const [newDppTitle, setNewDppTitle] = useState('');
  const [newDppTag, setNewDppTag] = useState('');
  const [newDppMin, setNewDppMin] = useState('40');
  const [newDppQs, setNewDppQs] = useState('12');
  const [dppActualDrafts, setDppActualDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [busyKeys, setBusyKeys] = useState<Set<string>>(() => new Set());
  const inFlightKeysRef = React.useRef<Set<string>>(new Set());

  const startBusyKey = (key: string): boolean => {
    if (inFlightKeysRef.current.has(key)) return false;
    inFlightKeysRef.current.add(key);
    setBusyKeys(new Set(inFlightKeysRef.current));
    return true;
  };

  const endBusyKey = (key: string) => {
    inFlightKeysRef.current.delete(key);
    setBusyKeys(new Set(inFlightKeysRef.current));
  };
  const [showProgress, setShowProgress] = useState<boolean>(() =>
    readBoolPref('gcc-curriculum-show-progress', true)
  );
  const [pendingOnly, setPendingOnly] = useState<boolean>(() =>
    readBoolPref('gcc-curriculum-pending-only', false)
  );
  const [tipDismissed, setTipDismissed] = useState<boolean>(() =>
    readBoolPref('gcc-curriculum-tip-dismissed', false)
  );
  const [sourceDraft, setSourceDraft] = useState<SourceDraft>({
    kind: 'batch',
    facultyName: '',
    programLabel: '',
    sourceUrl: '',
  });
  const [hourDrafts, setHourDrafts] = useState<Record<string, string>>({});
  const [editingDppId, setEditingDppId] = useState<string | null>(null);
  const [dppEditDraft, setDppEditDraft] = useState<DppEditDraft>({
    title: '',
    chapterTag: '',
    plannedDate: '',
    syllabus: '',
    estimatedMinutes: '45',
    questionCount: '',
    notes: '',
  });
  const [newDppDate, setNewDppDate] = useState('');
  const [newDppSyllabus, setNewDppSyllabus] = useState('');
  const [newTestTitle, setNewTestTitle] = useState('');
  const [newTestKind, setNewTestKind] = useState<PlannedTest['kind']>('weekly');
  const [newTestDate, setNewTestDate] = useState('');
  const [newTestSyllabus, setNewTestSyllabus] = useState('');
  const [editingTestId, setEditingTestId] = useState<string | null>(null);
  const [testEditDraft, setTestEditDraft] = useState<TestEditDraft>({
    title: '',
    kind: 'weekly',
    plannedDate: '',
    syllabus: '',
  });

  const toggleShowProgress = () => {
    setShowProgress((prev) => {
      const next = !prev;
      writeBoolPref('gcc-curriculum-show-progress', next);
      return next;
    });
  };

  const togglePendingOnly = () => {
    setPendingOnly((prev) => {
      const next = !prev;
      writeBoolPref('gcc-curriculum-pending-only', next);
      return next;
    });
  };

  const dismissTip = () => {
    setTipDismissed(true);
    writeBoolPref('gcc-curriculum-tip-dismissed', true);
  };

  React.useEffect(() => {
    if (sortedSubjects.length === 0) {
      if (selectedId) setSelectedId('');
      return;
    }
    const exists = sortedSubjects.some((s) => s.id === selectedId);
    if (!selectedId || !exists) {
      setSelectedId(sortedSubjects[0].id);
    }
  }, [sortedSubjects, selectedId]);

  const activeSubject = useMemo(
    () => sortedSubjects.find((s) => s.id === selectedId) ?? null,
    [sortedSubjects, selectedId]
  );

  const activeMastery = useMemo(
    () => mastery.subjects.find((m) => m.subjectId === selectedId) ?? null,
    [mastery, selectedId]
  );

  const planSectionsKey = (activeSubject?.planSections ?? [])
    .map((section) => `${section.id}:${section.targetHours}`)
    .join('|');

  React.useEffect(() => {
    setEditingDppId(null);
    setEditingTestId(null);
  }, [selectedId]);

  React.useEffect(() => {
    const binding = activeSubject?.sourceBinding;
    setSourceDraft({
      kind: binding?.kind ?? 'batch',
      facultyName: binding?.facultyName ?? '',
      programLabel: binding?.programLabel ?? '',
      sourceUrl: binding?.sourceUrl ?? '',
    });
  }, [
    selectedId,
    activeSubject?.sourceBinding?.kind,
    activeSubject?.sourceBinding?.facultyName,
    activeSubject?.sourceBinding?.programLabel,
    activeSubject?.sourceBinding?.sourceUrl,
  ]);

  React.useEffect(() => {
    const next: Record<string, string> = {};
    for (const section of activeSubject?.planSections ?? []) {
      next[section.id] = formatHoursInput(section.targetHours);
    }
    setHourDrafts(next);
  }, [selectedId, planSectionsKey]);

  const activeSubjectIdRef = React.useRef(selectedId);
  activeSubjectIdRef.current = selectedId;

  const handleSaveSource = async (kindOverride?: SourceKind) => {
    if (!activeSubject) return;
    const originSubjectId = activeSubject.id;
    const originSubjectName = activeSubject.name;
    const nextKind = kindOverride ?? sourceDraft.kind;
    setBusy(true);
    try {
      await api.patch(`/curriculum/subjects/${originSubjectId}/source`, {
        kind: nextKind,
        facultyName: sourceDraft.facultyName.trim(),
        programLabel: sourceDraft.programLabel.trim(),
        sourceUrl: sourceDraft.sourceUrl.trim(),
      });
      if (activeSubjectIdRef.current === originSubjectId) {
        setSourceDraft((prev) => ({ ...prev, kind: nextKind }));
      }
      await onRefresh();
      onNotify(
        nextKind === 'khazana'
          ? `Source set to Khazana for ${originSubjectName}. Content is preserved.`
          : `Source set to Current Batch for ${originSubjectName}.`,
        nextKind === 'khazana' ? 'amber' : 'olive'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save source settings.', 'red');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveHours = async () => {
    if (!activeSubject || !activeSubject.planSections) return;
    const sections = activeSubject.planSections.map((section) => {
      const raw = (hourDrafts[section.id] ?? formatHoursInput(section.targetHours)).trim();
      return {
        id: section.id,
        label: section.label,
        raw,
        targetHours: raw === '' ? Number.NaN : Number(raw),
      };
    });
    if (sections.some((section) => section.raw === '' || !Number.isFinite(section.targetHours) || section.targetHours < 0)) {
      onNotify('Target hours must be a non-negative number.', 'red');
      return;
    }
    setBusy(true);
    try {
      await api.patch(`/curriculum/subjects/${activeSubject.id}/plan`, {
        sections: sections.map(({ id, label, targetHours }) => ({ id, label, targetHours })),
      });
      await onRefresh();
      onNotify(`Saved target hours for ${activeSubject.name}.`, 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save target hours.', 'red');
    } finally {
      setBusy(false);
    }
  };

  const flashSaved = (id: string) => {
    setSavedFlashId(id);
    window.setTimeout(() => {
      setSavedFlashId((prev) => (prev === id ? null : prev));
    }, 1800);
  };

  const selectSubject = (id: string) => {
    userPickedSubjectRef.current = true;
    setSelectedId(id);
    setHourDrafts({});
    writeStringPref('gcc-selected-subject', id);
  };

  const handleRebalance = async () => {
    if (!activeSubject) return;
    const chapterById = new Map(activeSubject.chapters.map((chapter) => [chapter.id, chapter]));
    const sectionLectures = (activeSubject.planSections ?? []).flatMap((section) =>
      section.chapterIds.flatMap((chapterId) => chapterById.get(chapterId)?.lectures ?? [])
    );
    const incomplete = sectionLectures.filter((lecture) => !lecture.completed).length;
    setConfirmState({
      title: 'Rebalance Lecture Durations',
      confirmLabel: 'Rebalance Now',
      description: (
        <>
          Overwrite planned durations for <strong>{incomplete}</strong> incomplete lecture(s) across{' '}
          <strong>{activeSubject.planSections?.length ?? 0}</strong> section(s) to match target hours.
          Completed lectures stay fixed, and rebalanced durations become manual overrides protected from future PW sync.
        </>
      ),
      onConfirm: async () => {
        setConfirmState(null);
        setBusy(true);
        try {
          const res = await api.post<{ changedLectures: number }>(
            `/curriculum/subjects/${activeSubject.id}/rebalance`,
            { confirm: true }
          );
          await onRefresh();
          onNotify(
            res.changedLectures > 0
              ? `Rebalanced ${res.changedLectures} lecture duration(s) to exact target hours.`
              : 'All lecture durations already match target hours.',
            'olive'
          );
        } catch (err) {
          onNotify(err instanceof Error ? err.message : 'Failed to rebalance durations.', 'red');
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const startEditDpp = (dpp: DppItem) => {
    setEditingDppId(dpp.id);
    setDppEditDraft({
      title: dpp.title,
      chapterTag: dpp.chapterTag ?? '',
      plannedDate: dpp.plannedDate ?? '',
      syllabus: dpp.syllabus ?? '',
      estimatedMinutes: String(dpp.estimatedMinutes),
      questionCount: dpp.questionCount !== undefined ? String(dpp.questionCount) : '',
      notes: dpp.notes ?? '',
    });
  };

  const handleSaveDppEdit = async (dpp: DppItem) => {
    if (!activeSubject || !dppEditDraft.title.trim()) return;
    const minutes = Math.round(Number(dppEditDraft.estimatedMinutes));
    if (!Number.isFinite(minutes) || minutes < 10) {
      onNotify('Estimated minutes must be at least 10.', 'red');
      return;
    }
    const originSubjectId = activeSubject.id;
    const key = `dpp:${dpp.id}`;
    if (!startBusyKey(key)) return;
    try {
      await api.patch(`/curriculum/subjects/${originSubjectId}/dpps/${dpp.id}`, {
        title: dppEditDraft.title.trim(),
        chapterTag: dppEditDraft.chapterTag.trim(),
        plannedDate: dppEditDraft.plannedDate,
        syllabus: dppEditDraft.syllabus.trim(),
        estimatedMinutes: minutes,
        questionCount:
          dppEditDraft.questionCount.trim() === ''
            ? null
            : Math.max(0, Math.round(Number(dppEditDraft.questionCount))),
        notes: dppEditDraft.notes,
      });
      if (activeSubjectIdRef.current === originSubjectId) {
        setEditingDppId((prev) => (prev === dpp.id ? null : prev));
      }
      await onRefresh();
      onNotify(`Updated DPP "${dppEditDraft.title.trim()}".`, 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update DPP metadata.', 'red');
    } finally {
      endBusyKey(key);
    }
  };

  const handleAddPlannedTest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeSubject || !newTestTitle.trim() || !newTestDate) return;
    const originSubjectId = activeSubject.id;
    const key = `test-add:${originSubjectId}`;
    if (!startBusyKey(key)) return;
    try {
      await api.post(`/curriculum/subjects/${originSubjectId}/planned-tests`, {
        title: newTestTitle.trim(),
        kind: newTestKind,
        plannedDate: newTestDate,
        syllabus: newTestSyllabus.trim(),
      });
      if (activeSubjectIdRef.current === originSubjectId) {
        setNewTestTitle('');
        setNewTestDate('');
        setNewTestSyllabus('');
      }
      await onRefresh();
      onNotify('Planned test added.', 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to add planned test.', 'red');
    } finally {
      endBusyKey(key);
    }
  };

  const handleTogglePlannedTest = async (test: PlannedTest) => {
    if (!activeSubject) return;
    const key = `test:${test.id}`;
    if (!startBusyKey(key)) return;
    try {
      await api.patch(
        `/curriculum/subjects/${activeSubject.id}/planned-tests/${test.id}`,
        { completed: !test.completed }
      );
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update test.', 'red');
    } finally {
      endBusyKey(key);
    }
  };

  const startEditPlannedTest = (test: PlannedTest) => {
    setEditingTestId(test.id);
    setTestEditDraft({
      title: test.title,
      kind: test.kind,
      plannedDate: test.plannedDate,
      syllabus: test.syllabus,
    });
  };

  const handleSavePlannedTestEdit = async (test: PlannedTest) => {
    if (!activeSubject || !testEditDraft.title.trim() || !testEditDraft.plannedDate) return;
    const originSubjectId = activeSubject.id;
    const key = `test:${test.id}`;
    if (!startBusyKey(key)) return;
    try {
      await api.patch(`/curriculum/subjects/${originSubjectId}/planned-tests/${test.id}`, {
        title: testEditDraft.title.trim(),
        kind: testEditDraft.kind,
        plannedDate: testEditDraft.plannedDate,
        syllabus: testEditDraft.syllabus.trim(),
      });
      if (activeSubjectIdRef.current === originSubjectId) {
        setEditingTestId((prev) => (prev === test.id ? null : prev));
      }
      await onRefresh();
      onNotify('Planned test updated.', 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update planned test.', 'red');
    } finally {
      endBusyKey(key);
    }
  };

  const handleDeletePlannedTest = async (test: PlannedTest) => {
    if (!activeSubject) return;
    const key = `test:${test.id}`;
    if (!startBusyKey(key)) return;
    try {
      await api.delete(`/curriculum/subjects/${activeSubject.id}/planned-tests/${test.id}`);
      await onRefresh();
      onNotify(`Deleted planned test "${test.title}".`, 'amber');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to delete planned test.', 'red');
    } finally {
      endBusyKey(key);
    }
  };

  const handleAddSubject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSubjectName.trim()) return;
    setBusy(true);
    try {
      const res = await api.post<{ subject: Subject }>('/curriculum/subjects', {
        name: newSubjectName.trim(),
        code: newSubjectCode.trim() || undefined,
      });
      setNewSubjectName('');
      setNewSubjectCode('');
      userPickedSubjectRef.current = true;
      writeStringPref('gcc-selected-subject', res.subject.id);
      await onRefresh();
      setSelectedId(res.subject.id);
      onNotify(`Added subject ${res.subject.name}.`, 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to add subject.', 'red');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteSubject = (subj: Subject) => {
    const lectureCount = subj.chapters.reduce((acc, ch) => acc + ch.lectures.length, 0);
    setConfirmState({
      title: `Delete "${subj.name}"?`,
      confirmLabel: 'Delete Subject',
      danger: true,
      description: (
        <>
          This removes <strong>{subj.chapters.length}</strong> chapter(s),{' '}
          <strong>{lectureCount}</strong> lecture(s), and <strong>{subj.dpps.length}</strong> DPP(s)
          from your workspace.
        </>
      ),
      onConfirm: async () => {
        setConfirmState(null);
        setBusy(true);
        try {
          await api.delete(`/curriculum/subjects/${subj.id}`);
          await onRefresh();
          onNotify(`Deleted subject ${subj.name}.`, 'amber');
        } catch (err) {
          onNotify(err instanceof Error ? err.message : 'Failed to delete subject.', 'red');
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const handleDeleteChapter = (ch: Chapter) => {
    if (!activeSubject) return;
    setConfirmState({
      title: `Delete chapter "${ch.title}"?`,
      confirmLabel: 'Delete Chapter',
      danger: true,
      description: (
        <>
          This removes the chapter and its <strong>{ch.lectures.length}</strong> lecture(s) from{' '}
          <strong>{activeSubject.name}</strong>.
        </>
      ),
      onConfirm: async () => {
        setConfirmState(null);
        try {
          await api.delete(`/curriculum/subjects/${activeSubject.id}/chapters/${ch.id}`);
          await onRefresh();
          onNotify(`Removed chapter "${ch.title}".`, 'amber');
        } catch (err) {
          onNotify(err instanceof Error ? err.message : 'Failed to remove chapter.', 'red');
        }
      },
    });
  };

  const handleSaveDppActualMinutes = async (dpp: DppItem) => {
    if (!activeSubject) return;
    const raw = dppActualDrafts[dpp.id];
    if (raw === undefined) return;
    const clearDraft = () =>
      setDppActualDrafts((prev) => {
        if (!(dpp.id in prev)) return prev;
        const next = { ...prev };
        delete next[dpp.id];
        return next;
      });
    const key = `dpp-actual:${dpp.id}`;
    if (raw.trim() === '') {
      if (dpp.actualMinutes === undefined) {
        clearDraft();
        return;
      }
      if (!startBusyKey(key)) return;
      try {
        await api.patch(`/curriculum/subjects/${activeSubject.id}/dpps/${dpp.id}`, {
          actualMinutes: null,
        });
        clearDraft();
        await onRefresh();
        onNotify(`Cleared actual minutes for "${dpp.title}".`, 'cobalt');
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Failed to clear DPP actual minutes.', 'red');
      } finally {
        endBusyKey(key);
      }
      return;
    }
    const minutes = Math.max(1, Math.round(Number(raw)));
    if (!Number.isFinite(minutes)) {
      clearDraft();
      return;
    }
    if (!startBusyKey(key)) return;
    try {
      await api.patch(`/curriculum/subjects/${activeSubject.id}/dpps/${dpp.id}`, {
        actualMinutes: minutes,
      });
      clearDraft();
      flashSaved(dpp.id);
      await onRefresh();
      onNotify(`Saved ${minutes}m actual for "${dpp.title}".`, 'cobalt');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save DPP actual minutes.', 'red');
    } finally {
      endBusyKey(key);
    }
  };

  const handleAddDpp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeSubject || !newDppTitle.trim()) return;
    const originSubjectId = activeSubject.id;
    const key = `dpp-add:${originSubjectId}`;
    if (!startBusyKey(key)) return;
    try {
      await api.post(`/curriculum/subjects/${originSubjectId}/dpps`, {
        title: newDppTitle.trim(),
        chapterTag: newDppTag.trim() || undefined,
        estimatedMinutes: Math.max(10, Number(newDppMin) || 40),
        questionCount: Math.max(0, Number(newDppQs) || 0) || undefined,
        plannedDate: newDppDate || undefined,
        syllabus: newDppSyllabus.trim() || undefined,
      });
      if (activeSubjectIdRef.current === originSubjectId) {
        setNewDppTitle('');
        setNewDppTag('');
        setNewDppDate('');
        setNewDppSyllabus('');
      }
      await onRefresh();
      onNotify('Subject DPP added.', 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to add DPP.', 'red');
    } finally {
      endBusyKey(key);
    }
  };

  const handleToggleDpp = async (dpp: DppItem) => {
    if (!activeSubject) return;
    const key = `dpp:${dpp.id}`;
    if (!startBusyKey(key)) return;
    try {
      await api.patch(`/curriculum/subjects/${activeSubject.id}/dpps/${dpp.id}`, {
        completed: !dpp.completed,
      });
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update DPP.', 'red');
    } finally {
      endBusyKey(key);
    }
  };

  const handleDeleteDpp = async (dpp: DppItem) => {
    if (!activeSubject) return;
    const key = `dpp:${dpp.id}`;
    if (!startBusyKey(key)) return;
    try {
      await api.delete(`/curriculum/subjects/${activeSubject.id}/dpps/${dpp.id}`);
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to delete DPP.', 'red');
    } finally {
      endBusyKey(key);
    }
  };

  const topSubjectMasteryPct = mastery.subjects.reduce(
    (max, m) => (Math.round(m.masteryPct) > max ? Math.round(m.masteryPct) : max),
    0
  );

  return (
    <div className="flex-col gap-4">
      <div className="flex-between flex-wrap gap-2">
        <div className="flex-col" style={{ gap: '2px' }}>
          <span className="section-label-muted">SYLLABUS &amp; LECTURES</span>
          <h1 className="page-title-mono" style={{ margin: 0 }}>
            Curriculum &amp; DPPs
          </h1>
        </div>
        <div className="flex-row gap-2 flex-wrap" data-tour="curr-header-controls" style={{ alignItems: 'center' }}>
          <button
            type="button"
            className="declutter-chip"
            aria-pressed={showProgress}
            onClick={toggleShowProgress}
          >
            {showProgress && <Check size={11} />}
            Show progress
          </button>
          <button
            type="button"
            className="declutter-chip"
            aria-pressed={pendingOnly}
            onClick={togglePendingOnly}
          >
            {pendingOnly && <Check size={11} />}
            Pending only
          </button>
          <span className="badge badge-cobalt tabular-nums">
            {subjects.length} subjects · {Math.round(mastery.overallPct)}% overall mastery
          </span>
        </div>
      </div>

      {!tipDismissed && (
        <div className="feedback-callout flex-between gap-3" style={{ padding: '10px 14px', alignItems: 'center' }}>
          <span className="font-mono-tech" style={{ fontSize: '12px', color: 'inherit', flex: '1 1 260px', minWidth: 0 }}>
            TIP: Checking off the final lecture of a chapter automatically enrolls it in your Revision Queue. Toggle <strong>Show progress</strong> off for a calmer topic tree.
          </span>
          <button
            type="button"
            className="tip-dismiss hit-expand"
            style={{ flexShrink: 0 }}
            onClick={dismissTip}
          >
            Got it
          </button>
        </div>
      )}

      <section className="blueprint-panel flex-col gap-3" data-tour="curr-blueprint" style={{ padding: '20px' }}>
        <div className="flex-between flex-wrap gap-3">
          <div className="flex-col" style={{ gap: '3px' }}>
            <span className="font-mono-tech" style={{ fontSize: '10px', fontWeight: 700, letterSpacing: '0.1em', textTransform: 'uppercase', color: 'rgba(255,255,255,0.82)' }}>
              Blueprint // Syllabus Mastery Overview
            </span>
            <strong className="font-mono-tech" style={{ fontSize: '20px', color: '#ffffff' }}>
              All GATE Subjects ({subjects.length})
            </strong>
          </div>
          <div className="font-mono-tech tabular-nums" style={{ fontSize: '28px', fontWeight: 700, color: '#ffffff', lineHeight: 1 }}>
            {Math.round(mastery.overallPct)}%
          </div>
        </div>

        <div className="grid-4" style={{ gap: '12px' }}>
          {[
            {
              label: 'Overall Mastery',
              pct: Math.round(mastery.overallPct),
              isTop: true,
              meta: `${subjects.length} tracked`,
            },
            {
              label: 'Lectures',
              pct: Math.round(mastery.lecturesTotal > 0 ? (mastery.lecturesDone / mastery.lecturesTotal) * 100 : 0),
              isTop: false,
              meta: `${mastery.lecturesDone}/${mastery.lecturesTotal}`,
            },
            {
              label: 'Subject DPPs',
              pct: Math.round(mastery.dppsTotal > 0 ? (mastery.dppsDone / mastery.dppsTotal) * 100 : 0),
              isTop: false,
              meta: `${mastery.dppsDone}/${mastery.dppsTotal}`,
            },
            {
              label: 'PYQs',
              pct: Math.round(mastery.pyqTarget > 0 ? (mastery.pyqSolved / mastery.pyqTarget) * 100 : 0),
              isTop: false,
              meta: `${mastery.pyqSolved}/${mastery.pyqTarget}`,
            },
          ].map((stat) => (
            <div key={stat.label} className="flex-col" style={{ gap: '5px' }}>
              <div className="flex-between font-mono-tech tabular-nums" style={{ fontSize: '11px', color: '#ffffff' }}>
                <span style={{ opacity: 0.88 }}>{stat.label}</span>
                <strong>{stat.pct}%</strong>
              </div>
              {showProgress && (
                <div className="weightage-track" style={{ background: 'rgba(9, 9, 9, 0.35)' }}>
                  <div
                    className={`weightage-fill ${stat.isTop ? 'is-top' : ''}`}
                    style={{ transform: `scaleX(${Math.min(100, Math.max(0, stat.pct)) / 100})` }}
                  />
                </div>
              )}
              <span className="font-mono-tech tabular-nums" style={{ fontSize: '10px', color: 'rgba(255,255,255,0.78)' }}>
                {stat.meta}
              </span>
            </div>
          ))}
        </div>
      </section>

      <div className="bento-grid">
      <SubjectRail
        sortedSubjects={sortedSubjects}
        mastery={mastery}
        activeOrder={activeOrder}
        selectedId={selectedId}
        showProgress={showProgress}
        topSubjectMasteryPct={topSubjectMasteryPct}
        busy={busy}
        newSubjectName={newSubjectName}
        newSubjectCode={newSubjectCode}
        onNewSubjectNameChange={setNewSubjectName}
        onNewSubjectCodeChange={setNewSubjectCode}
        onSelectSubject={selectSubject}
        onAddSubject={(e) => void handleAddSubject(e)}
      />

      {/* Right pane: Subject Mastery Breakdown + Chapters/Lectures + Subject DPPs */}
      <div className="col-span-8 flex-col gap-4">
        {!activeSubject ? (
          <SurfaceCard code="CURRICULUM" title="Select a Subject" status="off">
            <PanelFrame padding="lg">
              <div className="ui-empty-state">
                <h3 className="ui-empty-title">No subject selected</h3>
                <p className="ui-empty-desc">
                  Add a PW subject on the left or run Sync Preview to import your chapters, lecture durations, and subject-level DPPs.
                </p>
              </div>
            </PanelFrame>
          </SurfaceCard>
        ) : (
          <>
            {/* Mastery Breakdown */}
            <div data-tour="curr-subject-header">
            <SurfaceCard
              code={`${activeSubject.code} // MASTERY TELEMETRY`}
              title={activeSubject.name}
              status={activeSubject.accent ?? 'olive'}
              headerRight={
                <div className="flex-row gap-2 flex-wrap">
                  {activeSubject.syllabusCheckpoints && (
                    <span className="badge badge-cobalt tabular-nums">
                      CP {activeSubject.syllabusCheckpoints.done}/{activeSubject.syllabusCheckpoints.total}
                    </span>
                  )}
                  {activeSubject.sourceBinding?.kind === 'khazana' && (
                    <span className="badge badge-amber">
                      <StatusDot color="amber" />
                      Khazana{activeSubject.sourceBinding.facultyName ? `: ${activeSubject.sourceBinding.facultyName}` : ''}
                    </span>
                  )}
                  <ActionButton
                    variant="danger"
                    size="sm"
                    onClick={() => void handleDeleteSubject(activeSubject)}
                  >
                    <Trash2 size={12} />
                    Delete Subject
                  </ActionButton>
                </div>
              }
            >
              <PanelFrame padding="md">
                <div className="grid-4">
                  <ProgressRing
                    percent={activeMastery?.masteryPct ?? 0}
                    color={activeSubject.accent ?? 'olive'}
                    size={76}
                    label="Overall Mastery"
                  />
                  <ProgressRing
                    percent={activeMastery?.lecturesPct ?? 0}
                    color="cobalt"
                    size={72}
                    label={`Lectures (${activeMastery?.lecturesDone ?? 0}/${activeMastery?.lecturesTotal ?? 0})`}
                  />
                  <ProgressRing
                    percent={activeMastery?.dppsPct ?? 0}
                    color="amber"
                    size={72}
                    label={`DPPs (${activeMastery?.dppsDone ?? 0}/${activeMastery?.dppsTotal ?? 0})`}
                  />
                  <ProgressRing
                    percent={activeMastery?.pyqPct ?? 0}
                    color="olive"
                    size={72}
                    label={`PYQs (${activeMastery?.pyqSolved ?? 0}/${activeMastery?.pyqTarget ?? 0})`}
                  />
                </div>
              </PanelFrame>
              {(() => {
                const sectionCount = activeSubject.planSections?.length ?? 0;
                const totalHours =
                  (activeSubject.planSections ?? []).reduce(
                    (sum, section) => sum + Number(section.targetHours || 0),
                    0
                  ) || (activeSubject.targetLectureMinutes ?? 0) / 60;
                const isKhazana = sourceDraft.kind === 'khazana';
                return (
                  <PanelFrame padding="sm" className="flex-col gap-2">
                    <div data-tour="curr-source-panel" className="flex-col gap-2">
                      <div className="flex-between flex-wrap gap-2">
                        <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
                          <span className="section-label-muted" style={{ fontSize: '10px' }}>
                            SOURCE
                          </span>
                          <span className={`badge ${isKhazana ? 'badge-amber' : 'badge-olive'}`}>
                            <StatusDot color={isKhazana ? 'amber' : 'olive'} />
                            {isKhazana ? 'Khazana' : 'Current Batch'}
                          </span>
                          {totalHours > 0 && (
                            <span className="badge badge-neutral tabular-nums">
                              <Clock size={10} />
                              {formatHoursInput(totalHours)}h target
                            </span>
                          )}
                          {sectionCount > 0 && (
                            <span className="badge badge-neutral">
                              {sectionCount} section{sectionCount === 1 ? '' : 's'}
                            </span>
                          )}
                        </div>
                        <div className="flex-row gap-1 flex-wrap">
                          <ActionButton
                            size="sm"
                            status={sourceDraft.kind === 'batch' ? 'olive' : 'off'}
                            disabled={busy || sourceDraft.kind === 'batch'}
                            onClick={() => void handleSaveSource('batch')}
                          >
                            Batch
                          </ActionButton>
                          <ActionButton
                            size="sm"
                            status={sourceDraft.kind === 'khazana' ? 'amber' : 'off'}
                            disabled={busy || sourceDraft.kind === 'khazana'}
                            onClick={() => void handleSaveSource('khazana')}
                          >
                            Khazana
                          </ActionButton>
                        </div>
                      </div>
                      <div className="grid-3" style={{ gap: '8px' }}>
                        <FieldInput
                          label="Faculty / Teacher"
                          placeholder={isKhazana ? 'e.g. Rahul Sir' : 'Batch faculty (optional)'}
                          value={sourceDraft.facultyName}
                          onChange={(e) =>
                            setSourceDraft((prev) => ({ ...prev, facultyName: e.target.value }))
                          }
                        />
                        <FieldInput
                          label="Program / Batch Label"
                          placeholder="e.g. Parakram 3.0 2027"
                          value={sourceDraft.programLabel}
                          onChange={(e) =>
                            setSourceDraft((prev) => ({ ...prev, programLabel: e.target.value }))
                          }
                        />
                        <FieldInput
                          label="Source URL"
                          placeholder="Optional link"
                          value={sourceDraft.sourceUrl}
                          onChange={(e) =>
                            setSourceDraft((prev) => ({ ...prev, sourceUrl: e.target.value }))
                          }
                        />
                      </div>
                      <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
                        <ActionButton
                          size="sm"
                          status="olive"
                          disabled={busy}
                          onClick={() => void handleSaveSource()}
                        >
                          <Save size={12} />
                          Save Source
                        </ActionButton>
                        <span className="font-mono-tech text-muted" style={{ fontSize: '10px' }}>
                          Batch / Khazana labels keep your existing chapters, lectures, and progress intact.
                        </span>
                      </div>
                    </div>
                  </PanelFrame>
                );
              })()}
              {(() => {
                const pinnedLists = listsForSubject(activeSubject, gateGrindSnapshot);
                if (pinnedLists.length === 0) return null;
                return (
                  <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
                    <span className="section-label-muted" style={{ fontSize: '10px' }}>
                      SAVED LISTS:
                    </span>
                    {pinnedLists.map((list) =>
                      list.url ? (
                        <a
                          key={list.id}
                          href={list.url}
                          target="_blank"
                          rel="noreferrer"
                          className="badge badge-cobalt"
                          style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                        >
                          {list.name} ({list.itemCount})
                          <ExternalLink size={10} />
                        </a>
                      ) : (
                        <span key={list.id} className="badge badge-cobalt">
                          {list.name} ({list.itemCount})
                        </span>
                      )
                    )}
                  </div>
                );
              })()}
            </SurfaceCard>
            </div>

            {/* Chapters & Lectures */}
            <ChaptersPanel
              key={activeSubject.id}
              subject={activeSubject}
              pendingOnly={pendingOnly}
              chapterPyqStats={pyqStats[activeSubject.id]?.chapters}
              onPracticeChapter={onPracticeChapter}
              onRefresh={onRefresh}
              onNotify={onNotify}
              onConfirmDeleteChapter={handleDeleteChapter}
            />

            <div data-tour="curr-dpps-panel">
            <DppsPanel
              subject={activeSubject}
              pendingOnly={pendingOnly}
              editingDppId={editingDppId}
              dppEditDraft={dppEditDraft}
              dppActualDrafts={dppActualDrafts}
              savedFlashId={savedFlashId}
              busyKeys={busyKeys}
              newDppTitle={newDppTitle}
              newDppTag={newDppTag}
              newDppDate={newDppDate}
              newDppMin={newDppMin}
              newDppQs={newDppQs}
              newDppSyllabus={newDppSyllabus}
              onSetEditingDppId={setEditingDppId}
              onChangeDppEditDraft={setDppEditDraft}
              onChangeDppActualDraft={(id, value) =>
                setDppActualDrafts((prev) => ({ ...prev, [id]: value }))
              }
              onStartEditDpp={startEditDpp}
              onSaveDppEdit={(dpp) => void handleSaveDppEdit(dpp)}
              onToggleDpp={(dpp) => void handleToggleDpp(dpp)}
              onSaveDppActualMinutes={(dpp) => void handleSaveDppActualMinutes(dpp)}
              onDeleteDpp={(dpp) => void handleDeleteDpp(dpp)}
              onNewDppTitleChange={setNewDppTitle}
              onNewDppTagChange={setNewDppTag}
              onNewDppDateChange={setNewDppDate}
              onNewDppMinChange={setNewDppMin}
              onNewDppQsChange={setNewDppQs}
              onNewDppSyllabusChange={setNewDppSyllabus}
              onAddDpp={(e) => void handleAddDpp(e)}
            />
            </div>

            <div data-tour="curr-tests-panel">
            <PlannedTestsPanel
              subject={activeSubject}
              editingTestId={editingTestId}
              testEditDraft={testEditDraft}
              busyKeys={busyKeys}
              newTestTitle={newTestTitle}
              newTestKind={newTestKind}
              newTestDate={newTestDate}
              newTestSyllabus={newTestSyllabus}
              onSetEditingTestId={setEditingTestId}
              onChangeTestEditDraft={setTestEditDraft}
              onStartEditTest={startEditPlannedTest}
              onSaveTestEdit={(test) => void handleSavePlannedTestEdit(test)}
              onToggleTest={(test) => void handleTogglePlannedTest(test)}
              onDeleteTest={(test) => void handleDeletePlannedTest(test)}
              onNewTestTitleChange={setNewTestTitle}
              onNewTestKindChange={setNewTestKind}
              onNewTestDateChange={setNewTestDate}
              onNewTestSyllabusChange={setNewTestSyllabus}
              onAddTest={(e) => void handleAddPlannedTest(e)}
            />
            </div>

            <div data-tour="curr-target-hours">
            <TargetHoursPanel
              subject={activeSubject}
              hourDrafts={hourDrafts}
              busy={busy}
              onChangeHourDraft={(sectionId, value) =>
                setHourDrafts((prev) => ({ ...prev, [sectionId]: value }))
              }
              onSaveHours={() => void handleSaveHours()}
              onRebalance={() => void handleRebalance()}
            />
            </div>
          </>
        )}
      </div>
      </div>
      <ConfirmModal
        open={confirmState !== null}
        onClose={() => setConfirmState(null)}
        title={confirmState?.title ?? 'Confirm'}
        description={confirmState?.description ?? ''}
        confirmLabel={confirmState?.confirmLabel ?? 'Confirm'}
        danger={confirmState?.danger}
        onConfirm={() => {
          if (confirmState) void confirmState.onConfirm();
        }}
      />
    </div>
  );
};
