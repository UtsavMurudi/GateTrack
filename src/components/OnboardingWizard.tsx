import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import type {
  AppBootstrapResponse,
  GateBranchCode,
  SubjectTemplateSummary,
  TimetableGoalMode,
} from '@shared/types';
import { api } from '@/utils/api';
import {
  diffDays,
  getBrowserTimezoneOffset,
  isIsoDateInput,
} from '@/utils/format';
import type { ThemeMode } from '@/utils/theme';
import { ActionButton, StatusDot } from './ui';
import { StartPathStep, type StartPath } from './onboarding/StartPathStep';
import { ExamRhythmStep } from './onboarding/ExamRhythmStep';
import { IntegrationsStep } from './onboarding/IntegrationsStep';
import { ReviewStep } from './onboarding/ReviewStep';
import { ArrowLeft, ArrowRight, X } from 'lucide-react';

export type { StartPath };

export interface OnboardingWizardProps {
  open: boolean;
  data: AppBootstrapResponse;
  themeMode: ThemeMode;
  onThemeChange: (mode: ThemeMode) => void;
  onComplete: (navigateTab?: string, startFullTour?: boolean) => Promise<void>;
  onSkip: () => Promise<void>;
  onNotify: (message: string, tone?: 'olive' | 'amber' | 'cobalt' | 'red') => void;
}

const STARTER_CODES = ['EM', 'DL', 'PDS'];

function phaseLabelFromDays(daysLeft: number): string {
  if (daysLeft > 300) return 'Foundation';
  if (daysLeft > 150) return 'Deep PYQ Grind';
  if (daysLeft > 45) return 'Mock & Revision';
  return 'Exam Sprint';
}

const STEP_NAMES = [
  'Starting path',
  'Exam goal and pace',
  'Focus subjects and sync',
  'Ready to launch',
];

export const OnboardingWizard: React.FC<OnboardingWizardProps> = ({
  open,
  data,
  themeMode,
  onThemeChange,
  onComplete,
  onSkip,
  onNotify,
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const prevOpenRef = useRef(false);
  const titleId = useId();

  const hasExisting = data.subjects.length > 0;
  const browserOffset = useMemo(() => getBrowserTimezoneOffset(), []);

  const [step, setStep] = useState(0);
  const [startPath, setStartPath] = useState<StartPath>(hasExisting ? 'keep' : 'template');
  const [primaryBranch, setPrimaryBranch] = useState<GateBranchCode>(data.settings.examBranch ?? 'CSE');
  const [secondaryBranch, setSecondaryBranch] = useState<string>(data.settings.secondaryBranch ?? '');
  const [templateSubjects, setTemplateSubjects] = useState<SubjectTemplateSummary[]>([]);
  const [templateLoaded, setTemplateLoaded] = useState(false);

  const [examDate, setExamDate] = useState(data.settings.examDate);
  const [timezoneOffset, setTimezoneOffset] = useState(data.settings.timezoneOffset);
  const [weekdayMin, setWeekdayMin] = useState(data.settings.weekdayCapacityMinutes);
  const [weekendMin, setWeekendMin] = useState(data.settings.weekendCapacityMinutes);
  const [goalMode, setGoalMode] = useState<TimetableGoalMode>(
    data.settings.timetableGoal?.mode ?? 'hours_per_day',
  );

  const [selectedSubjectIds, setSelectedSubjectIds] = useState<string[]>(
    data.settings.activeSubjectIds ?? [],
  );

  const [ggKeyDraft, setGgKeyDraft] = useState('');
  const [ggSaved, setGgSaved] = useState(data.setupChecklist.hasGateGrindKey);
  const [ttTokenDraft, setTtTokenDraft] = useState('');
  const [ttSaved, setTtSaved] = useState(data.setupChecklist.hasTickTickToken);

  const [busy, setBusy] = useState<string | null>(null);
  const [inlineError, setInlineError] = useState<string | null>(null);
  const [startGuidedTour, setStartGuidedTour] = useState(true);
  const templateAutoSelectedRef = useRef(false);

  // Reset draft state only when the dialog transitions from closed -> open
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const justOpened = open && !prevOpenRef.current;
    prevOpenRef.current = open;

    if (open) {
      if (justOpened) {
        setStep(0);
        setInlineError(null);
        setStartGuidedTour(true);
        setStartPath(data.subjects.length > 0 ? 'keep' : 'template');
        setExamDate(data.settings.examDate);
        setTimezoneOffset(data.settings.timezoneOffset);
        setWeekdayMin(data.settings.weekdayCapacityMinutes);
        setWeekendMin(data.settings.weekendCapacityMinutes);
        setGoalMode(data.settings.timetableGoal?.mode ?? 'hours_per_day');
        setSelectedSubjectIds(data.settings.activeSubjectIds ?? []);
        setGgSaved(data.setupChecklist.hasGateGrindKey);
        setTtSaved(data.setupChecklist.hasTickTickToken);
        setGgKeyDraft('');
        setTtTokenDraft('');
        templateAutoSelectedRef.current = false;
      }
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [
    open,
    data.subjects.length,
    data.settings.examDate,
    data.settings.timezoneOffset,
    data.settings.weekdayCapacityMinutes,
    data.settings.weekendCapacityMinutes,
    data.settings.timetableGoal?.mode,
    data.settings.activeSubjectIds,
    data.setupChecklist.hasGateGrindKey,
    data.setupChecklist.hasTickTickToken,
  ]);

  // Load CS/IT syllabus template once without resetting wizard step/drafts
  useEffect(() => {
    if (!open || templateLoaded) return;
    let cancelled = false;
    void api
      .get<{ schemaVersion: number; subjects: SubjectTemplateSummary[] }>(
        '/sync/subjects-template',
      )
      .then((res) => {
        if (!cancelled) {
          setTemplateSubjects(res.subjects ?? []);
          setTemplateLoaded(true);
        }
      })
      .catch(() => {
        // Leave templateLoaded false so reopening retries after a transient error
      });
    return () => {
      cancelled = true;
    };
  }, [open, templateLoaded]);

  const templateTotals = useMemo(() => {
    return templateSubjects.reduce(
      (acc, s) => ({
        subjects: acc.subjects + 1,
        chapters: acc.chapters + s.chapterCount,
        lectures: acc.lectures + s.lectureCount,
        dpps: acc.dpps + s.dppCount,
        tests: acc.tests + s.plannedTestCount,
      }),
      { subjects: 0, chapters: 0, lectures: 0, dpps: 0, tests: 0 },
    );
  }, [templateSubjects]);

  const candidateSubjects = useMemo(() => {
    if (startPath === 'template') {
      return templateSubjects.map((s) => ({
        id: s.id,
        code: s.code,
        name: s.name,
        meta: s.lectureCount > 0 ? `${s.lectureCount} lec · ${s.dppCount} DPP` : 'PYQ & aptitude track',
      }));
    }
    if (startPath === 'keep') {
      return [...data.subjects]
        .sort((a, b) => a.order - b.order)
        .map((s) => {
          const lecCount = s.chapters.reduce((sum, ch) => sum + ch.lectures.length, 0);
          return {
            id: s.id,
            code: s.code,
            name: s.name,
            meta: lecCount > 0 ? `${lecCount} lec · ${s.dpps.length} DPP` : `${s.pyqSolved}/${s.pyqTarget} PYQ`,
          };
        });
    }
    return [];
  }, [startPath, templateSubjects, data.subjects]);

  // Pre-select a smart starter trio when switching to template with nothing picked yet
  const handleSelectPath = (next: StartPath) => {
    setStartPath(next);
    setInlineError(null);
    if (next === 'template') {
      templateAutoSelectedRef.current = true;
      const starter = templateSubjects
        .filter((s) => STARTER_CODES.includes(s.code.toUpperCase()))
        .map((s) => s.id);
      setSelectedSubjectIds(
        starter.length > 0 ? starter : templateSubjects.slice(0, 3).map((s) => s.id),
      );
    } else if (next === 'keep') {
      setSelectedSubjectIds(data.settings.activeSubjectIds ?? []);
    } else {
      setSelectedSubjectIds([]);
    }
  };

  // Ensure template starter selection populates once template metadata loads
  useEffect(() => {
    if (
      open &&
      startPath === 'template' &&
      templateSubjects.length > 0 &&
      selectedSubjectIds.length === 0 &&
      !templateAutoSelectedRef.current
    ) {
      const starter = templateSubjects
        .filter((s) => STARTER_CODES.includes(s.code.toUpperCase()))
        .map((s) => s.id);
      if (starter.length > 0) {
        templateAutoSelectedRef.current = true;
        setSelectedSubjectIds(starter);
      }
    }
  }, [open, startPath, templateSubjects, selectedSubjectIds.length]);

  const toggleSubjectId = (id: string) => {
    setSelectedSubjectIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const applyStarterTrio = () => {
    const starter = candidateSubjects
      .filter((s) => STARTER_CODES.includes(s.code.toUpperCase()))
      .map((s) => s.id);
    setSelectedSubjectIds(
      starter.length > 0 ? starter : candidateSubjects.slice(0, 3).map((s) => s.id),
    );
  };

  const examDateValid = isIsoDateInput(examDate);
  const daysLeft = examDateValid ? Math.max(0, diffDays(data.today, examDate)) : null;
  const phaseName = daysLeft !== null ? phaseLabelFromDays(daysLeft) : 'Invalid date';
  const totalSteps = 4;

  const handleRestoreBackupFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy('restore');
    setInlineError(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Record<string, unknown>;
      await api.post('/sync/restore', { data: parsed });
      await api.patch('/settings/onboarding', { completed: true });
      onNotify(`Restored workspace from ${file.name}.`, 'olive');
      await onComplete('dashboard');
    } catch (err) {
      setInlineError(err instanceof Error ? err.message : 'Invalid backup JSON file.');
    } finally {
      setBusy(null);
      e.target.value = '';
    }
  };

  const handleSaveGgKey = async () => {
    const trimmed = ggKeyDraft.trim();
    if (trimmed.length < 8) {
      setInlineError('Paste a valid GATE Grind access key (8+ characters, usually pyq_...).');
      return;
    }
    setBusy('gg');
    setInlineError(null);
    try {
      await api.post('/sync/gategrind/key', { key: trimmed });
      setGgKeyDraft('');
      setGgSaved(true);
      onNotify('GATE Grind key saved to server/.env.', 'olive');
    } catch (err) {
      setInlineError(err instanceof Error ? err.message : 'Failed to save GATE Grind key.');
    } finally {
      setBusy(null);
    }
  };

  const handleSaveTtToken = async () => {
    const trimmed = ttTokenDraft.trim();
    if (trimmed.length < 8) {
      setInlineError('Paste a valid TickTick Personal API token (8+ characters).');
      return;
    }
    setBusy('tt');
    setInlineError(null);
    try {
      await api.post('/ticktick/token', { token: trimmed });
      setTtTokenDraft('');
      setTtSaved(true);
      onNotify('TickTick token saved to server/.env.', 'olive');
    } catch (err) {
      setInlineError(err instanceof Error ? err.message : 'Failed to save TickTick token.');
    } finally {
      setBusy(null);
    }
  };

  const handleLaunchDemoNow = async () => {
    setBusy('demo');
    setInlineError(null);
    try {
      await api.post('/sync/demo/load');
      await api.patch('/settings/onboarding', { completed: true });
      onNotify('Demo Workspace loaded. Wipe anytime from Settings.', 'amber');
      await onComplete('dashboard');
    } catch (err) {
      setInlineError(err instanceof Error ? err.message : 'Failed to load Demo Workspace.');
    } finally {
      setBusy(null);
    }
  };

  const timezoneOffsetValid = /^[+-](?:0\d|1[0-4]):?[0-5]\d$/.test(timezoneOffset.trim());

  const handleFinish = async () => {
    setBusy('finish');
    setInlineError(null);
    try {
      if (startPath === 'demo') {
        await handleLaunchDemoNow();
        return;
      }

      if (!timezoneOffsetValid) {
        setInlineError('Enter a valid UTC offset like +0530 or -0400.');
        return;
      }

      if (startPath === 'template') {
        await api.post('/pyq/apply-branch', {
          primaryBranch,
          secondaryBranch: secondaryBranch || undefined,
          mode: hasExisting ? 'merge' : 'replace',
        });
      }

      await api.patch('/settings', {
        examDate,
        timezoneOffset: timezoneOffset.trim(),
        weekdayCapacityMinutes: weekdayMin,
        weekendCapacityMinutes: weekendMin,
        examBranch: primaryBranch,
        secondaryBranch: secondaryBranch ? (secondaryBranch as GateBranchCode) : null,
        ...(startPath !== 'keep'
          ? {
              dailyEffortTargetMinutes: weekdayMin,
              weeklyEffortTargetMinutes: weekdayMin * 5 + weekendMin * 2,
            }
          : {}),
        themeMode,
      });

      let validSelected =
        startPath === 'template' || startPath === 'keep' ? selectedSubjectIds : [];

      if (startPath === 'template' && data.subjects.length > 0 && validSelected.length > 0) {
        const selectedCodesUpper = new Set(
          templateSubjects
            .filter((s) => validSelected.includes(s.id))
            .map((s) => s.code.toUpperCase()),
        );
        const existingByCode = new Map(
          data.subjects.map((s) => [s.code.toUpperCase(), s.id]),
        );
        validSelected = validSelected.map((id) => {
          const tpl = templateSubjects.find((s) => s.id === id);
          if (!tpl) return id;
          return existingByCode.get(tpl.code.toUpperCase()) ?? id;
        });
        // Also preserve any existing subject matching selected codes
        for (const code of selectedCodesUpper) {
          const existingId = existingByCode.get(code);
          if (existingId && !validSelected.includes(existingId)) {
            validSelected.push(existingId);
          }
        }
      }

      await api.patch('/timetable/goal', {
        mode: goalMode,
        ...(startPath === 'keep' || startPath === 'template' || validSelected.length > 0
          ? { activeSubjectIds: validSelected }
          : {}),
      });

      await api.patch('/settings/onboarding', { completed: true });

      const targetTab = validSelected.length > 0 ? 'timetable' : 'dashboard';
      onNotify(
        startPath === 'template'
          ? `Workbench ready — ${primaryBranch}${secondaryBranch ? ` + ${secondaryBranch}` : ''} syllabus loaded.`
          : 'Setup saved. Your workbench is ready.',
        'olive',
      );
      await onComplete(targetTab, startGuidedTour);
    } catch (err) {
      setInlineError(err instanceof Error ? err.message : 'Could not finish setup.');
    } finally {
      setBusy(null);
    }
  };

  const handlePrimaryNext = () => {
    setInlineError(null);
    if (step === 0 && startPath === 'demo') {
      void handleLaunchDemoNow();
      return;
    }
    if (step === 1 && !examDateValid) {
      setInlineError('Enter a valid exam date (YYYY-MM-DD) before continuing.');
      return;
    }
    if (step === 1 && !timezoneOffsetValid) {
      setInlineError('Enter a valid UTC offset like +0530 or -0400 before continuing.');
      return;
    }
    if (step < totalSteps - 1) {
      setStep((prev) => prev + 1);
      return;
    }
    void handleFinish();
  };

  const selectedCodes = useMemo(() => {
    const idSet = new Set(selectedSubjectIds);
    return candidateSubjects.filter((s) => idSet.has(s.id)).map((s) => s.code);
  }, [candidateSubjects, selectedSubjectIds]);

  const goalModeLabel =
    goalMode === 'hours_per_day'
      ? 'Daily Hours'
      : goalMode === 'active_in_days'
        ? 'Finish Active'
        : 'Finish Syllabus';

  return (
    <dialog
      ref={dialogRef}
      className="onboarding-dialog onboarding-dialog-enter"
      aria-labelledby={titleId}
      {...({ closedby: 'closerequest' } as Record<string, string>)}
      onCancel={(e) => {
        e.preventDefault();
        if (busy !== null) return;
        void onSkip();
      }}
    >
      {/* Top Progress Header */}
      <div className="onboarding-header">
        <div className="onboarding-progress-wrap">
          <progress
            className="onboarding-progress"
            value={step + 1}
            max={totalSteps}
            aria-label="Setup progress"
          />
          <span className="onboarding-step-label">
            Step {step + 1} of {totalSteps}
          </span>
        </div>

        <div className="flex-row gap-2">
          <button
            type="button"
            className="onboarding-skip-btn"
            onClick={() => void onSkip()}
            disabled={busy !== null}
          >
            Skip for now
          </button>
          <ActionButton
            variant="ghost"
            size="sm"
            aria-label="Close setup wizard"
            onClick={() => void onSkip()}
            disabled={busy !== null}
          >
            <X size={15} aria-hidden="true" />
          </ActionButton>
        </div>
      </div>

      {/* Screen-reader live step announcement */}
      <div className="sr-only" aria-live="polite">
        Step {step + 1} of {totalSteps}: {STEP_NAMES[step]}
      </div>

      {/* Step Body */}
      <div className="onboarding-body">
        {inlineError && (
          <div className="ui-alert ui-alert-danger" role="alert">
            <StatusDot color="red" />
            <span>{inlineError}</span>
          </div>
        )}

        {step === 0 && (
          <StartPathStep
            titleId={titleId}
            hasExisting={hasExisting}
            existingSubjectCount={data.subjects.length}
            startPath={startPath}
            primaryBranch={primaryBranch}
            secondaryBranch={secondaryBranch}
            onPrimaryBranchChange={setPrimaryBranch}
            onSecondaryBranchChange={setSecondaryBranch}
            templateTotals={templateTotals}
            busy={busy}
            fileInputRef={fileInputRef}
            onSelectPath={handleSelectPath}
            onRestoreBackupFile={(e) => void handleRestoreBackupFile(e)}
          />
        )}

        {step === 1 && (
          <ExamRhythmStep
            titleId={titleId}
            examDate={examDate}
            timezoneOffset={timezoneOffset}
            browserOffset={browserOffset}
            daysLeft={daysLeft}
            phaseName={phaseName}
            weekdayMin={weekdayMin}
            weekendMin={weekendMin}
            goalMode={goalMode}
            themeMode={themeMode}
            onExamDateChange={setExamDate}
            onTimezoneOffsetChange={setTimezoneOffset}
            onWeekdayMinChange={setWeekdayMin}
            onWeekendMinChange={setWeekendMin}
            onGoalModeChange={setGoalMode}
            onThemeChange={onThemeChange}
          />
        )}

        {step === 2 && (
          <IntegrationsStep
            titleId={titleId}
            candidateSubjects={candidateSubjects}
            selectedSubjectIds={selectedSubjectIds}
            ggKeyDraft={ggKeyDraft}
            ggSaved={ggSaved}
            ttTokenDraft={ttTokenDraft}
            ttSaved={ttSaved}
            busy={busy}
            onApplyStarterTrio={applyStarterTrio}
            onClearSubjects={() => setSelectedSubjectIds([])}
            onToggleSubjectId={toggleSubjectId}
            onGgKeyDraftChange={setGgKeyDraft}
            onSaveGgKey={() => void handleSaveGgKey()}
            onTtTokenDraftChange={setTtTokenDraft}
            onSaveTtToken={() => void handleSaveTtToken()}
          />
        )}

        {step === 3 && (
          <ReviewStep
            titleId={titleId}
            startPath={startPath}
            templateSubjectCount={templateTotals.subjects}
            existingSubjectCount={data.subjects.length}
            selectedCodes={selectedCodes}
            examDate={examDate}
            examDateValid={examDateValid}
            daysLeft={daysLeft}
            weekdayMin={weekdayMin}
            weekendMin={weekendMin}
            goalModeLabel={goalModeLabel}
            ggSaved={ggSaved}
            ttSaved={ttSaved}
            timezoneOffset={timezoneOffset}
            themeMode={themeMode}
            startGuidedTour={startGuidedTour}
            onStartGuidedTourChange={setStartGuidedTour}
          />
        )}
      </div>

      {/* Footer Navigation */}
      <div className="onboarding-footer">
        <div>
          {step > 0 ? (
            <ActionButton
              variant="ghost"
              size="sm"
              disabled={busy !== null}
              onClick={() => {
                setInlineError(null);
                setStep((prev) => Math.max(0, prev - 1));
              }}
            >
              <ArrowLeft size={13} aria-hidden="true" />
              Back
            </ActionButton>
          ) : (
            <span className="font-mono-tech text-dim" style={{ fontSize: '11px' }}>
              Press Esc to skip anytime
            </span>
          )}
        </div>

        <div className="flex-row gap-2">
          {step < totalSteps - 1 ? (
            <ActionButton
              variant="primary"
              disabled={busy !== null}
              onClick={handlePrimaryNext}
              autoFocus
            >
              {busy === 'demo'
                ? 'Loading Demo...'
                : step === 0 && startPath === 'demo'
                  ? 'Load Demo & Explore'
                  : 'Continue'}
              <ArrowRight size={14} aria-hidden="true" />
            </ActionButton>
          ) : (
            <button
              type="button"
              className="btn-pop"
              disabled={busy !== null}
              onClick={() => void handleFinish()}
              autoFocus
            >
              {busy === 'finish'
                ? 'Setting up...'
                : selectedCodes.length > 0
                  ? "Open Today's Plan"
                  : 'Launch Workbench'}
              <ArrowRight size={15} className="nudge-arrow" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
    </dialog>
  );
};
