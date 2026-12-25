import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import type {
  AppBootstrapResponse,
  SubjectTemplateSummary,
  TimetableGoalMode,
} from '@shared/types';
import { api } from '@/utils/api';
import {
  diffDays,
  formatDateShort,
  formatMinutes,
  getBrowserTimezoneOffset,
  isIsoDateInput,
} from '@/utils/format';
import { WALKTHROUGHS } from '@/data/walkthroughs';
import type { ThemeMode } from '@/utils/theme';
import {
  ActionButton,
  FieldInput,
  RangeSlider,
  StatusDot,
  ThemeSwitch,
} from './ui';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  ChevronDown,
  KeyRound,
  ShieldCheck,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';

export type StartPath = 'keep' | 'template' | 'demo' | 'blank';

export interface OnboardingWizardProps {
  open: boolean;
  data: AppBootstrapResponse;
  themeMode: ThemeMode;
  onThemeChange: (mode: ThemeMode) => void;
  onComplete: (navigateTab?: string, startFullTour?: boolean) => Promise<void>;
  onSkip: () => Promise<void>;
  onNotify: (message: string, tone?: 'olive' | 'amber' | 'cobalt' | 'red') => void;
}

const RHYTHM_PRESETS = [
  { key: 'light', label: 'Light · 2.5h / 4h', weekdayMin: 150, weekendMin: 240 },
  { key: 'balanced', label: 'Balanced · 4h / 6h', weekdayMin: 240, weekendMin: 360 },
  { key: 'intense', label: 'Intense · 6h / 8h', weekdayMin: 360, weekendMin: 480 },
] as const;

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
        if (!cancelled) setTemplateLoaded(true);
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
    if (open && startPath === 'template' && templateSubjects.length > 0 && selectedSubjectIds.length === 0) {
      const starter = templateSubjects
        .filter((s) => STARTER_CODES.includes(s.code.toUpperCase()))
        .map((s) => s.id);
      if (starter.length > 0) setSelectedSubjectIds(starter);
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

  const handleFinish = async () => {
    setBusy('finish');
    setInlineError(null);
    try {
      if (startPath === 'demo') {
        await handleLaunchDemoNow();
        return;
      }

      if (startPath === 'template') {
        await api.post('/sync/seed-subjects');
      }

      await api.patch('/settings', {
        examDate,
        timezoneOffset,
        weekdayCapacityMinutes: weekdayMin,
        weekendCapacityMinutes: weekendMin,
        dailyEffortTargetMinutes: weekdayMin,
        weeklyEffortTargetMinutes: weekdayMin * 5 + weekendMin * 2,
        themeMode,
      });

      const validSelected =
        startPath === 'template' || startPath === 'keep' ? selectedSubjectIds : [];

      await api.patch('/timetable/goal', {
        mode: goalMode,
        ...(validSelected.length > 0 ? { activeSubjectIds: validSelected } : {}),
      });

      await api.patch('/settings/onboarding', { completed: true });

      const targetTab = validSelected.length > 0 ? 'timetable' : 'dashboard';
      onNotify(
        startPath === 'template'
          ? `Workbench ready — ${templateTotals.subjects || 11} GATE CS/IT subjects loaded.`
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
          <div key="step-0" className="onboarding-step-content">
            <div className="blueprint-panel onboarding-hero-strip">
              <div className="flex-between flex-wrap gap-2">
                <div>
                  <h1 id={titleId} className="onboarding-title">
                    Welcome to GATE Command Center
                  </h1>
                  <p className="onboarding-subtitle">
                    Local-first study workbench — adaptive timetable, FSRS revision, PYQs &amp; effort rings. Takes ~45 seconds.
                  </p>
                </div>
                <span className="badge onboarding-local-badge">
                  <ShieldCheck size={12} aria-hidden="true" />
                  100% Local · Zero Cloud
                </span>
              </div>
            </div>

            <div className="onboarding-path-list" role="radiogroup" aria-label="Choose how to start">
              {hasExisting && (
                <button
                  type="button"
                  role="radio"
                  aria-checked={startPath === 'keep'}
                  className="onboarding-path-card"
                  onClick={() => handleSelectPath('keep')}
                >
                  <div className="flex-1">
                    <div className="onboarding-path-title">
                      Keep my existing workspace
                      <span className="badge badge-cobalt">Current</span>
                    </div>
                    <div className="onboarding-path-desc">
                      Preserves your {data.subjects.length} loaded subject{data.subjects.length === 1 ? '' : 's'} and progress while updating exam date, pace, and starter queue.
                    </div>
                  </div>
                  <span className="onboarding-radio-dot" aria-hidden="true">
                    {startPath === 'keep' && <Check size={11} strokeWidth={3} />}
                  </span>
                </button>
              )}

              <button
                type="button"
                role="radio"
                aria-checked={startPath === 'template'}
                className="onboarding-path-card"
                onClick={() => handleSelectPath('template')}
              >
                <div className="flex-1">
                  <div className="onboarding-path-title">
                    <BookOpen size={14} aria-hidden="true" />
                    {hasExisting
                      ? 'Merge missing GATE CS/IT template subjects'
                      : 'Start with GATE CS/IT Syllabus Template'}
                    {!hasExisting && <span className="badge badge-olive">Recommended</span>}
                  </div>
                  <div className="onboarding-path-desc">
                    {templateTotals.subjects > 0
                      ? `${templateTotals.subjects} subjects · ${templateTotals.chapters} chapters · ${templateTotals.lectures} lectures · ${templateTotals.dpps} DPPs · ${templateTotals.tests} planned tests — zero personal progress.`
                      : 'Sanitized 11-subject CS/IT catalog with chapters, lectures, DPPs, and planned tests — zero personal progress.'}
                  </div>
                </div>
                <span className="onboarding-radio-dot" aria-hidden="true">
                  {startPath === 'template' && <Check size={11} strokeWidth={3} />}
                </span>
              </button>

              <button
                type="button"
                role="radio"
                aria-checked={startPath === 'demo'}
                className="onboarding-path-card"
                onClick={() => handleSelectPath('demo')}
              >
                <div className="flex-1">
                  <div className="onboarding-path-title">
                    <Sparkles size={14} aria-hidden="true" />
                    Explore Demo Workspace first
                    <span className="badge badge-amber">Preview</span>
                  </div>
                  <div className="onboarding-path-desc">
                    Try sample subjects, due FSRS revisions, pace history, and effort rings right away. Wipe cleanly in one click from Settings.
                  </div>
                </div>
                <span className="onboarding-radio-dot" aria-hidden="true">
                  {startPath === 'demo' && <Check size={11} strokeWidth={3} />}
                </span>
              </button>

              <button
                type="button"
                role="radio"
                aria-checked={startPath === 'blank'}
                className="onboarding-path-card"
                onClick={() => handleSelectPath('blank')}
              >
                <div className="flex-1">
                  <div className="onboarding-path-title">
                    <Upload size={14} aria-hidden="true" />
                    Start blank or restore a JSON backup
                  </div>
                  <div className="onboarding-path-desc">
                    Skip templates to add your own branch/subjects manually, or restore an exported <code>db.json</code> backup file.
                  </div>
                </div>
                <span className="onboarding-radio-dot" aria-hidden="true">
                  {startPath === 'blank' && <Check size={11} strokeWidth={3} />}
                </span>
              </button>
            </div>

            {startPath === 'blank' && (
              <div className="flex-row gap-2 flex-wrap" style={{ paddingLeft: '4px' }}>
                <ActionButton
                  size="sm"
                  disabled={busy === 'restore'}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Upload size={13} aria-hidden="true" />
                  {busy === 'restore' ? 'Restoring...' : 'Restore JSON Backup'}
                </ActionButton>
                <span className="font-mono-tech text-dim" style={{ fontSize: '11px' }}>
                  Optional — you can also click Continue to set your exam target first.
                </span>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/json"
                  style={{ display: 'none' }}
                  onChange={(e) => void handleRestoreBackupFile(e)}
                />
              </div>
            )}
          </div>
        )}

        {step === 1 && (
          <div key="step-1" className="onboarding-step-content">
            <div>
              <h1 id={titleId} className="onboarding-title">
                Set your exam target &amp; daily rhythm
              </h1>
              <p className="onboarding-subtitle">
                Drives your countdown, adaptive daily queue, and pace calibration. You can tweak everything anytime.
              </p>
            </div>

            <div className="grid-2" style={{ gap: '12px' }}>
              <div>
                <FieldInput
                  label="Target Exam Date"
                  type="date"
                  value={examDate}
                  onChange={(e) => setExamDate(e.target.value)}
                  hint="Default: Feb 5, 2028"
                />
                <div className="flex-row gap-2 flex-wrap" style={{ marginTop: '8px' }}>
                  <span className="countdown-pill">
                    {daysLeft !== null ? `${daysLeft}d remaining` : '—'}
                  </span>
                  <span className="badge badge-neutral">{phaseName}</span>
                </div>
              </div>

              <div>
                <FieldInput
                  label="Local Timezone Offset"
                  value={timezoneOffset}
                  onChange={(e) => setTimezoneOffset(e.target.value)}
                  placeholder="+0530"
                  hint="Used for daily cutoffs & TickTick sync"
                />
                {browserOffset !== timezoneOffset && (
                  <div style={{ marginTop: '8px' }}>
                    <ActionButton
                      size="sm"
                      variant="ghost"
                      onClick={() => setTimezoneOffset(browserOffset)}
                    >
                      Use detected offset ({browserOffset})
                    </ActionButton>
                  </div>
                )}
              </div>
            </div>

            <div className="flex-col gap-2">
              <div className="field-label">Realistic study capacity</div>
              <div className="onboarding-preset-row">
                {RHYTHM_PRESETS.map((preset) => {
                  const active =
                    weekdayMin === preset.weekdayMin && weekendMin === preset.weekendMin;
                  return (
                    <button
                      key={preset.key}
                      type="button"
                      className="onboarding-chip"
                      aria-pressed={active}
                      onClick={() => {
                        setWeekdayMin(preset.weekdayMin);
                        setWeekendMin(preset.weekendMin);
                      }}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
              <div className="grid-2" style={{ gap: '12px', marginTop: '4px' }}>
                <RangeSlider
                  min={2}
                  max={10}
                  step={0.5}
                  value={+(weekdayMin / 60).toFixed(1)}
                  onChange={(v) => setWeekdayMin(Math.round(v * 60))}
                  label="Weekday Capacity"
                  valueDisplay={`${(weekdayMin / 60).toFixed(1)}h`}
                  accentColor="cobalt"
                />
                <RangeSlider
                  min={2}
                  max={12}
                  step={0.5}
                  value={+(weekendMin / 60).toFixed(1)}
                  onChange={(v) => setWeekendMin(Math.round(v * 60))}
                  label="Weekend Capacity"
                  valueDisplay={`${(weekendMin / 60).toFixed(1)}h`}
                  accentColor="amber"
                />
              </div>
            </div>

            <div className="onboarding-mode-row">
              <div className="flex-col gap-2">
                <div className="field-label">Planning mode</div>
                <div className="onboarding-seg" role="group" aria-label="Planning mode">
                  {([
                    { key: 'hours_per_day', label: 'Daily Hours' },
                    { key: 'active_in_days', label: 'Finish Active' },
                    { key: 'syllabus_in_days', label: 'Finish Syllabus' },
                  ] as Array<{ key: TimetableGoalMode; label: string }>).map((m) => (
                    <button
                      key={m.key}
                      type="button"
                      className="onboarding-seg-btn"
                      aria-pressed={goalMode === m.key}
                      onClick={() => setGoalMode(m.key)}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex-col gap-2">
                <div className="field-label">Appearance</div>
                <div style={{ display: 'inline-flex', width: 'fit-content' }}>
                  <ThemeSwitch mode={themeMode} onChange={onThemeChange} label="Choose theme" />
                </div>
              </div>
            </div>
          </div>
        )}

        {step === 2 && (
          <div key="step-2" className="onboarding-step-content">
            <div>
              <h1 id={titleId} className="onboarding-title">
                {candidateSubjects.length > 0
                  ? 'Pick 2–3 starter subjects & optional sync'
                  : 'Connect optional tools (or skip)'}
              </h1>
              <p className="onboarding-subtitle">
                {candidateSubjects.length > 0
                  ? 'Your daily queue interleaves only your active subjects so you never feel buried under the full syllabus.'
                  : 'Everything works 100% offline. You can connect these anytime later in Settings.'}
              </p>
            </div>

            {candidateSubjects.length > 0 && (
              <div className="flex-col gap-2">
                <div className="flex-between flex-wrap gap-2">
                  <span className="badge badge-cobalt tabular-nums">
                    {selectedSubjectIds.length} active selected
                  </span>
                  <div className="flex-row gap-2">
                    <ActionButton size="sm" variant="ghost" onClick={applyStarterTrio}>
                      Starter trio (EM · DL · PDS)
                    </ActionButton>
                    {selectedSubjectIds.length > 0 && (
                      <ActionButton
                        size="sm"
                        variant="ghost"
                        onClick={() => setSelectedSubjectIds([])}
                      >
                        Clear
                      </ActionButton>
                    )}
                  </div>
                </div>
                <div className="onboarding-subject-grid">
                  {candidateSubjects.map((subj) => {
                    const active = selectedSubjectIds.includes(subj.id);
                    return (
                      <button
                        key={subj.id}
                        type="button"
                        className="onboarding-subject-pill"
                        aria-pressed={active}
                        onClick={() => toggleSubjectId(subj.id)}
                      >
                        <div className="flex-between" style={{ width: '100%' }}>
                          <span style={{ fontWeight: 700, fontSize: '12.5px' }}>{subj.code}</span>
                          {active && <Check size={13} aria-hidden="true" />}
                        </div>
                        <span
                          className="text-muted"
                          style={{
                            fontSize: '11px',
                            lineHeight: 1.3,
                            display: '-webkit-box',
                            WebkitLineClamp: 1,
                            WebkitBoxOrient: 'vertical',
                            overflow: 'hidden',
                          }}
                        >
                          {subj.name}
                        </span>
                        <span className="text-dim" style={{ fontSize: '10px' }}>
                          {subj.meta}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="flex-col gap-2">
              <div className="field-label">Optional sync integrations</div>

              <details className="onboarding-disclosure">
                <summary>
                  <span className="flex-row gap-2">
                    <KeyRound size={13} aria-hidden="true" />
                    GATE Grind Direct Sync
                  </span>
                  <span className="flex-row gap-2">
                    <span className={`badge ${ggSaved ? 'badge-olive' : 'badge-neutral'}`}>
                      {ggSaved ? 'Connected' : 'Optional'}
                    </span>
                    <ChevronDown size={14} aria-hidden="true" />
                  </span>
                </summary>
                <div className="onboarding-disclosure-body">
                  <p className="onboarding-path-desc" style={{ margin: 0 }}>
                    Pull solved PYQ counts, accuracy, and mock attempts automatically. Saved exclusively to <code>server/.env</code> — never in <code>db.json</code>.
                  </p>
                  <div className="flex-row gap-2 flex-wrap">
                    <div className="flex-1" style={{ minWidth: '200px' }}>
                      <FieldInput
                        type="password"
                        aria-label="GATE Grind access key"
                        placeholder="Paste GATE Grind key (pyq_...)..."
                        value={ggKeyDraft}
                        onChange={(e) => setGgKeyDraft(e.target.value)}
                      />
                    </div>
                    <ActionButton
                      size="sm"
                      variant="primary"
                      disabled={busy === 'gg' || !ggKeyDraft.trim()}
                      onClick={() => void handleSaveGgKey()}
                    >
                      {busy === 'gg' ? 'Saving...' : 'Save to .env'}
                    </ActionButton>
                  </div>
                </div>
              </details>

              <details className="onboarding-disclosure">
                <summary>
                  <span className="flex-row gap-2">
                    <KeyRound size={13} aria-hidden="true" />
                    TickTick Stopwatch Telemetry
                  </span>
                  <span className="flex-row gap-2">
                    <span className={`badge ${ttSaved ? 'badge-olive' : 'badge-neutral'}`}>
                      {ttSaved ? 'Connected' : 'Optional'}
                    </span>
                    <ChevronDown size={14} aria-hidden="true" />
                  </span>
                </summary>
                <div className="onboarding-disclosure-body">
                  <p className="onboarding-path-desc" style={{ margin: 0 }}>
                    Feed your daily effort ring using Stopwatch (<code>type=1</code>) focus sessions. Stored only in <code>server/.env</code>.
                  </p>
                  <div className="flex-row gap-2 flex-wrap">
                    <div className="flex-1" style={{ minWidth: '200px' }}>
                      <FieldInput
                        type="password"
                        aria-label="TickTick Personal API Token"
                        placeholder="Paste TickTick Personal API token..."
                        value={ttTokenDraft}
                        onChange={(e) => setTtTokenDraft(e.target.value)}
                      />
                    </div>
                    <ActionButton
                      size="sm"
                      variant="primary"
                      disabled={busy === 'tt' || !ttTokenDraft.trim()}
                      onClick={() => void handleSaveTtToken()}
                    >
                      {busy === 'tt' ? 'Saving...' : 'Save to .env'}
                    </ActionButton>
                  </div>
                </div>
              </details>
            </div>
          </div>
        )}

        {step === 3 && (
          <div key="step-3" className="onboarding-step-content">
            <div>
              <h1 id={titleId} className="onboarding-title">
                Your workbench is ready
              </h1>
              <p className="onboarding-subtitle">
                Review your setup below. Nothing locks you in — replay this wizard anytime from Settings.
              </p>
            </div>

            <div className="onboarding-summary-grid">
              <div className="onboarding-summary-cell">
                <span className="onboarding-summary-k">Workspace</span>
                <span className="onboarding-summary-v">
                  {startPath === 'template'
                    ? `${templateTotals.subjects || 11} GATE CS/IT subjects`
                    : startPath === 'keep'
                      ? `${data.subjects.length} existing subject${data.subjects.length === 1 ? '' : 's'}`
                      : 'Clean empty slate'}
                </span>
              </div>

              <div className="onboarding-summary-cell">
                <span className="onboarding-summary-k">Starter Queue</span>
                <span className="onboarding-summary-v">
                  {selectedCodes.length > 0
                    ? selectedCodes.join(' · ')
                    : 'Choose later in Timetable'}
                </span>
              </div>

              <div className="onboarding-summary-cell">
                <span className="onboarding-summary-k">Exam Target</span>
                <span className="onboarding-summary-v">
                  {examDateValid ? `${formatDateShort(examDate)} · ${daysLeft}d left` : 'Invalid date'}
                </span>
              </div>

              <div className="onboarding-summary-cell">
                <span className="onboarding-summary-k">Daily Rhythm</span>
                <span className="onboarding-summary-v">
                  {formatMinutes(weekdayMin)} wk / {formatMinutes(weekendMin)} we · {goalModeLabel}
                </span>
              </div>
            </div>

            <div className="flex-row gap-2 flex-wrap">
              <span className={`badge ${ggSaved ? 'badge-olive' : 'badge-neutral'}`}>
                <StatusDot color={ggSaved ? 'olive' : 'off'} />
                GATE Grind: {ggSaved ? 'Connected' : 'Configure later'}
              </span>
              <span className={`badge ${ttSaved ? 'badge-olive' : 'badge-neutral'}`}>
                <StatusDot color={ttSaved ? 'olive' : 'off'} />
                TickTick: {ttSaved ? 'Connected' : 'Configure later'}
              </span>
              <span className="badge badge-neutral">
                TZ {timezoneOffset} · Theme {themeMode}
              </span>
            </div>

            <div className="feedback-callout" style={{ padding: '14px 16px', borderRadius: '14px' }}>
              <div style={{ fontSize: '12.5px', fontWeight: 700, marginBottom: '4px' }}>
                Suggested first win
              </div>
              <div style={{ fontSize: '12px', lineHeight: 1.55 }}>
                {selectedCodes.length > 0
                  ? `Clicking Open Today's Plan takes you straight to your ${selectedCodes[0]} block and starts the interactive one-by-one feature walkthrough.`
                  : startPath === 'blank'
                    ? 'Launching opens your clean workbench and walks you through every tool step by step so nothing is hidden.'
                    : 'Launching opens your Timetable and walks you through every day-to-day action one by one.'}
              </div>
              <label
                className="flex-row gap-2"
                style={{
                  marginTop: '10px',
                  paddingTop: '10px',
                  borderTop: '1px solid var(--feedback-line)',
                  cursor: 'pointer',
                  alignItems: 'center',
                  fontSize: '12px',
                  fontWeight: 600,
                }}
              >
                <input
                  type="checkbox"
                  checked={startGuidedTour}
                  onChange={(e) => setStartGuidedTour(e.target.checked)}
                />
                <span>Start one-by-one guided walkthrough right after launching (all {WALKTHROUGHS.length} tours)</span>
              </label>
            </div>
          </div>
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
