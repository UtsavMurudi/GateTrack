import React, { useMemo, useState } from 'react';
import type {
  AppMeta,
  AppSettings,
  GoalSummary,
  Subject,
  TimetableGoalMode,
} from '@shared/types';
import { diffDays, formatMinutes } from '@/utils/format';
import {
  SurfaceCard,
  RangeSlider,
  FieldInput,
  FieldSelect,
  PanelFrame,
  StatusDot,
  ActionButton,
} from './ui';
import { Plus, RefreshCw, X } from 'lucide-react';

export interface GoalPatchPayload {
  mode?: TimetableGoalMode;
  targetDate?: string | null;
  targetDays?: number;
  includeDpps?: boolean;
  includePyqs?: boolean;
  includeRevisions?: boolean;
  includeTests?: boolean;
  activeSubjectIds?: string[];
  subjectTargetDates?: Record<string, string | null>;
}

export interface GoalPlannerPanelProps {
  today: string;
  subjects: Subject[];
  settings: AppSettings;
  meta: AppMeta;
  goalSummary?: GoalSummary;
  busy: boolean;
  onPatchGoal: (patch: GoalPatchPayload) => Promise<void>;
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<boolean | void>;
  onRebuildToday: () => Promise<void>;
}

function formatHoursWithPace(rawMin: number, adjMin: number, pace: number): string {
  const adjText = formatMinutes(adjMin);
  if (Math.abs(pace - 1) < 0.01 || rawMin === adjMin) return adjText;
  return `${adjText} (${formatMinutes(rawMin)} raw · ${pace.toFixed(2)}×)`;
}

function statusBadgeMeta(status: GoalSummary['status'] | undefined): {
  label: string;
  cls: string;
  led: 'olive' | 'amber' | 'cobalt' | 'red';
} {
  if (status === 'no_active_subjects') {
    return { label: 'Pick Subjects', cls: 'badge badge-amber', led: 'amber' };
  }
  if (status === 'all_done') {
    return { label: 'All Done', cls: 'badge badge-olive', led: 'olive' };
  }
  if (status === 'behind') {
    return { label: 'Behind', cls: 'badge badge-red', led: 'red' };
  }
  if (status === 'tight') {
    return { label: 'Tight', cls: 'badge badge-amber', led: 'amber' };
  }
  return { label: 'On Track', cls: 'badge badge-olive', led: 'olive' };
}

export const GoalPlannerPanel: React.FC<GoalPlannerPanelProps> = ({
  today,
  subjects,
  settings,
  meta,
  goalSummary,
  busy,
  onPatchGoal,
  onUpdateSettings,
  onRebuildToday,
}) => {
  const [pickSubjectId, setPickSubjectId] = useState('');
  const [daysDraft, setDaysDraft] = useState('');
  const [daysError, setDaysError] = useState<string | null>(null);
  const [draftWeekdayMin, setDraftWeekdayMin] = useState(settings.weekdayCapacityMinutes);
  const [draftWeekendMin, setDraftWeekendMin] = useState(settings.weekendCapacityMinutes);

  React.useEffect(() => {
    setDraftWeekdayMin(settings.weekdayCapacityMinutes);
    setDraftWeekendMin(settings.weekendCapacityMinutes);
  }, [settings.weekdayCapacityMinutes, settings.weekendCapacityMinutes]);

  const goal = settings.timetableGoal ?? {
    mode: 'hours_per_day' as const,
    includeDpps: true,
    includePyqs: false,
    includeRevisions: true,
    includeTests: false,
  };
  const activeIds = settings.activeSubjectIds ?? [];
  const activeSet = useMemo(() => new Set(activeIds), [activeIds]);
  const pace = meta.currentPaceFactor || 1;

  const weekdayHours = +(draftWeekdayMin / 60).toFixed(1);
  const weekendHours = +(draftWeekendMin / 60).toFixed(1);

  const inactiveSubjects = useMemo(
    () =>
      [...subjects]
        .sort((a, b) => a.order - b.order)
        .filter((s) => !activeSet.has(s.id))
        .map((s) => {
          const lecRem = s.chapters.reduce(
            (sum, c) => sum + c.lectures.filter((l) => !l.completed).length,
            0,
          );
          const lecMin = s.chapters.reduce(
            (sum, c) =>
              sum + c.lectures.reduce((acc, l) => acc + (l.completed ? 0 : l.durationMinutes || 0), 0),
            0,
          );
          const dppRem = s.dpps.filter((d) => !d.completed).length;
          return { subject: s, lecRem, lecMin, dppRem };
        }),
    [subjects, activeSet],
  );

  const badge = statusBadgeMeta(goalSummary?.status);
  const isOverCap =
    goalSummary !== undefined &&
    goalSummary.status === 'behind' &&
    goalSummary.requiredMinutesPerDay > goalSummary.dailyCapacityMinutes;
  const suggestedCapMinutes = isOverCap
    ? Math.min(720, Math.ceil(goalSummary!.requiredMinutesPerDay / 30) * 30)
    : settings.weekdayCapacityMinutes;

  const currentTargetDate =
    goal.mode === 'syllabus_in_days'
      ? goal.targetDate || settings.examDate
      : goal.targetDate || '';
  const currentDaysLeft = currentTargetDate
    ? Math.max(1, diffDays(today, currentTargetDate))
    : undefined;

  const handleAddSubject = () => {
    if (!pickSubjectId || activeSet.has(pickSubjectId)) return;
    void onPatchGoal({ activeSubjectIds: [...activeIds, pickSubjectId] });
    setPickSubjectId('');
  };

  const handleRemoveSubject = (subjectId: string) => {
    void onPatchGoal({
      activeSubjectIds: activeIds.filter((id) => id !== subjectId),
      subjectTargetDates: { [subjectId]: null },
    });
  };

  const handleApplyTargetDays = () => {
    if (busy) return;
    const n = Math.round(Number(daysDraft));
    if (!Number.isFinite(n) || n < 1 || n > 730) {
      setDaysError('Enter a whole number between 1 and 730 days.');
      return;
    }
    setDaysError(null);
    void onPatchGoal({ targetDays: n });
    setDaysDraft('');
  };

  const modeOptions: Array<{ key: TimetableGoalMode; label: string }> = [
    { key: 'hours_per_day', label: 'Daily Hours' },
    { key: 'active_in_days', label: 'Finish Active' },
    { key: 'syllabus_in_days', label: 'Finish Syllabus' },
  ];

  return (
    <SurfaceCard
      code="GOAL PLANNER"
      title="Study Goal & Active Subjects"
      status={badge.led}
      headerRight={
        <div className="flex-row gap-2 flex-wrap">
          <span className={badge.cls}>
            <StatusDot color={badge.led} />
            {badge.label}
          </span>
          <ActionButton
            size="sm"
            disabled={busy}
            onClick={() => void onRebuildToday()}
            title="Rebuild Today's uncompleted, unlocked blocks using your current active subjects"
          >
            <RefreshCw size={12} />
            Rebuild Today
          </ActionButton>
        </div>
      }
    >
      <div className="flex-col gap-3">
        {/* Goal Mode Switch + Scope Toggles */}
        <div className="flex-between flex-wrap gap-3">
          <div className="seg" role="tablist" aria-label="Goal planning mode">
            {modeOptions.map((opt) => (
              <button
                key={opt.key}
                type="button"
                role="tab"
                className="seg-btn"
                aria-selected={goal.mode === opt.key}
                disabled={busy}
                onClick={() => void onPatchGoal({ mode: opt.key })}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex-row gap-3 flex-wrap font-mono-tech" style={{ fontSize: '11.5px' }}>
            <label className="flex-row gap-1" style={{ cursor: 'pointer', alignItems: 'center' }}>
              <input
                type="checkbox"
                checked={goal.includeDpps}
                disabled={busy}
                onChange={(e) => void onPatchGoal({ includeDpps: e.target.checked })}
              />
              <span>DPPs (after chapter)</span>
            </label>
            <label className="flex-row gap-1" style={{ cursor: 'pointer', alignItems: 'center' }}>
              <input
                type="checkbox"
                checked={goal.includePyqs}
                disabled={busy}
                onChange={(e) => void onPatchGoal({ includePyqs: e.target.checked })}
              />
              <span>PYQs</span>
            </label>
            <label className="flex-row gap-1" style={{ cursor: 'pointer', alignItems: 'center' }}>
              <input
                type="checkbox"
                checked={goal.includeRevisions}
                disabled={busy}
                onChange={(e) => void onPatchGoal({ includeRevisions: e.target.checked })}
              />
              <span>Due revisions</span>
            </label>
            <label className="flex-row gap-1" style={{ cursor: 'pointer', alignItems: 'center' }}>
              <input
                type="checkbox"
                checked={Boolean(goal.includeTests)}
                disabled={busy}
                onChange={(e) => void onPatchGoal({ includeTests: e.target.checked })}
              />
              <span>Tests</span>
            </label>
          </div>
        </div>

        {/* Live Goal Readout */}
        {goalSummary && (
          <PanelFrame padding="sm">
            <div className="grid-3" style={{ gap: '12px' }}>
              <div className="flex-col gap-1">
                <span className="section-label-muted" style={{ fontSize: '9px' }}>
                  {goal.mode === 'hours_per_day' ? 'DAILY CAP' : 'NEEDED / DAY'}
                </span>
                <span
                  className={`font-mono-tech tabular-nums ${
                    goalSummary.status === 'behind'
                      ? 'text-red'
                      : goalSummary.status === 'tight'
                        ? 'text-amber'
                        : 'text-cobalt'
                  }`}
                  style={{ fontSize: '20px', fontWeight: 700 }}
                >
                  {formatMinutes(goalSummary.requiredMinutesPerDay)}
                </span>
                <span className="font-mono-tech text-dim tabular-nums" style={{ fontSize: '10px' }}>
                  Cap: {formatMinutes(goalSummary.dailyCapacityMinutes)}
                  {goalSummary.daysUntilTarget !== undefined
                    ? ` · ${goalSummary.daysUntilTarget}d left`
                    : ''}
                </span>
              </div>

              <div className="flex-col gap-1">
                <span className="section-label-muted" style={{ fontSize: '9px' }}>
                  ACTIVE REMAINING
                </span>
                <span className="font-mono-tech text-bright tabular-nums" style={{ fontSize: '17px', fontWeight: 700 }}>
                  {activeIds.length === 0
                    ? 'None picked'
                    : formatHoursWithPace(
                        goalSummary.activeRemainingMinutes,
                        goalSummary.activeRemainingAdjustedMinutes,
                        pace,
                      )}
                </span>
                <span className="font-mono-tech text-dim" style={{ fontSize: '10px' }}>
                  {goalSummary.activeProjectedFinishDate
                    ? `Est. finish: ${goalSummary.activeProjectedFinishDate}`
                    : 'Add subjects below'}
                </span>
              </div>

              <div className="flex-col gap-1">
                <span className="section-label-muted" style={{ fontSize: '9px' }}>
                  FULL SYLLABUS
                </span>
                <span className="font-mono-tech text-amber tabular-nums" style={{ fontSize: '17px', fontWeight: 700 }}>
                  {formatHoursWithPace(
                    goalSummary.syllabusRemainingMinutes,
                    goalSummary.syllabusRemainingAdjustedMinutes,
                    pace,
                  )}
                </span>
                <span className="font-mono-tech text-dim" style={{ fontSize: '10px' }}>
                  {goalSummary.syllabusProjectedFinishDate
                    ? `Est. finish: ${goalSummary.syllabusProjectedFinishDate}`
                    : 'Complete'}
                </span>
              </div>
            </div>
          </PanelFrame>
        )}

        {/* Over-capacity warning with one-click Raise Cap */}
        {isOverCap && goalSummary && (
          <div
            className="ui-alert ui-alert-warn flex-between flex-wrap gap-2"
            style={{ alignItems: 'center' }}
          >
            <span style={{ fontSize: '12px' }}>
              <strong>
                Behind by ~{goalSummary.daysBehind}d.
              </strong>{' '}
              To hit your target, you need{' '}
              <strong className="tabular-nums">
                {formatMinutes(goalSummary.requiredMinutesPerDay)}/day
              </strong>{' '}
              (Today stays capped at{' '}
              <strong className="tabular-nums">
                {formatMinutes(goalSummary.dailyCapacityMinutes)}
              </strong>
              ).
            </span>
            {suggestedCapMinutes > settings.weekdayCapacityMinutes && (
              <ActionButton
                size="sm"
                variant="primary"
                status="amber"
                disabled={busy}
                onClick={() =>
                  void onUpdateSettings({
                    weekdayCapacityMinutes: suggestedCapMinutes,
                    weekendCapacityMinutes: Math.max(settings.weekendCapacityMinutes, suggestedCapMinutes),
                  })
                }
              >
                Raise cap to {formatMinutes(suggestedCapMinutes)}
              </ActionButton>
            )}
          </div>
        )}

        {/* Shared Deadline Controls (for Finish Active / Finish Syllabus) */}
        {(goal.mode === 'active_in_days' || goal.mode === 'syllabus_in_days') && (
          <div className="grid-2" style={{ gap: '12px', alignItems: 'end' }}>
            <div className="flex-row gap-2" style={{ alignItems: 'end' }}>
              <div className="flex-1">
                <FieldInput
                  type="number"
                  min={1}
                  max={730}
                  label={
                    goal.mode === 'syllabus_in_days'
                      ? 'Finish Syllabus in N Days'
                      : 'Shared Active Deadline (N Days)'
                  }
                  placeholder={currentDaysLeft ? String(currentDaysLeft) : 'e.g. 30'}
                  value={daysDraft}
                  aria-invalid={daysError ? true : undefined}
                  onChange={(e) => {
                    setDaysDraft(e.target.value);
                    if (daysError) setDaysError(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleApplyTargetDays();
                  }}
                />
                {daysError && (
                  <div className="font-mono-tech text-red" style={{ fontSize: '11px', marginTop: '4px' }}>
                    {daysError}
                  </div>
                )}
              </div>
              <ActionButton size="sm" disabled={busy || !daysDraft} onClick={handleApplyTargetDays}>
                Set Days
              </ActionButton>
            </div>
            <div className="flex-row gap-2" style={{ alignItems: 'end' }}>
              <div className="flex-1">
                <FieldInput
                  type="date"
                  label="Anchored Target Date"
                  value={currentTargetDate}
                  min={today}
                  disabled={busy}
                  onChange={(e) =>
                    void onPatchGoal({ targetDate: e.target.value || null })
                  }
                />
              </div>
              {goal.targetDate && (
                <ActionButton
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => void onPatchGoal({ targetDate: null })}
                  title="Clear target date"
                >
                  Clear
                </ActionButton>
              )}
            </div>
          </div>
        )}

        {/* Daily Capacity Sliders */}
        <div className="grid-2" style={{ gap: '12px' }}>
          <RangeSlider
            min={1}
            max={12}
            step={0.5}
            value={weekdayHours}
            onChange={(val) => setDraftWeekdayMin(Math.round(val * 60))}
            onCommit={(val) => {
              void onUpdateSettings({ weekdayCapacityMinutes: Math.round(val * 60) }).then((ok) => {
                if (ok === false) setDraftWeekdayMin(settings.weekdayCapacityMinutes);
              });
            }}
            label="Weekday Capacity"
            valueDisplay={`${weekdayHours.toFixed(1)}h`}
            footerLeft="Whole blocks only · Never split"
            footerRight="1h — 12h"
            accentColor="cobalt"
          />
          <RangeSlider
            min={1}
            max={14}
            step={0.5}
            value={weekendHours}
            onChange={(val) => setDraftWeekendMin(Math.round(val * 60))}
            onCommit={(val) => {
              void onUpdateSettings({ weekendCapacityMinutes: Math.round(val * 60) }).then((ok) => {
                if (ok === false) setDraftWeekendMin(settings.weekendCapacityMinutes);
              });
            }}
            label="Weekend Capacity"
            valueDisplay={`${weekendHours.toFixed(1)}h`}
            footerLeft="Smooth rollover"
            footerRight="1h — 14h"
            accentColor="amber"
          />
        </div>

        {/* Active Subjects List + Optional Per-Subject Target Dates */}
        <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: '12px' }}>
          <div className="flex-between flex-wrap gap-2" style={{ marginBottom: '8px' }}>
            <span className="section-label-muted" style={{ fontSize: '10px' }}>
              ACTIVE SUBJECTS ({activeIds.length}) — SCHEDULES ONLY THESE + DUE REVISIONS
            </span>
            <div className="flex-row gap-2" style={{ alignItems: 'center' }}>
              <div style={{ minWidth: '220px' }}>
                <FieldSelect
                  value={pickSubjectId}
                  onChange={(e) => setPickSubjectId(e.target.value)}
                  aria-label="Pick a subject to add to active study list"
                >
                  <option value="">+ Pick subject to study…</option>
                  {inactiveSubjects.map(({ subject, lecRem, lecMin, dppRem }) => (
                    <option key={subject.id} value={subject.id}>
                      {subject.code} · {subject.name} ({lecRem} lec / {dppRem} DPP ·{' '}
                      {formatMinutes(lecMin)})
                    </option>
                  ))}
                </FieldSelect>
              </div>
              <ActionButton
                size="sm"
                variant="primary"
                status="olive"
                disabled={busy || !pickSubjectId}
                onClick={handleAddSubject}
              >
                <Plus size={12} />
                Add
              </ActionButton>
            </div>
          </div>

          {!goalSummary || goalSummary.subjectStatuses.length === 0 ? (
            <PanelFrame padding="sm">
              <div className="ui-empty-state" style={{ padding: '14px' }}>
                <span className="font-mono-tech text-muted" style={{ fontSize: '12px' }}>
                  No active subjects selected yet. Pick one or more subjects above to populate your study queue.
                </span>
              </div>
            </PanelFrame>
          ) : (
            <div className="flex-col gap-2">
              {goalSummary.subjectStatuses.map((st) => {
                const perSubjDate = settings.subjectTargetDates?.[st.subjectId] ?? '';
                return (
                  <div
                    key={st.subjectId}
                    className={`ui-list-item flex-between flex-wrap gap-2 ${
                      st.isComplete ? 'ui-list-item-done' : ''
                    }`}
                    style={{ padding: '8px 12px' }}
                  >
                    <div className="flex-col" style={{ minWidth: '180px', flex: 1 }}>
                      <div className="flex-row gap-2" style={{ alignItems: 'center' }}>
                        <StatusDot color={st.isComplete ? 'olive' : perSubjDate ? 'amber' : 'cobalt'} />
                        <span className="ui-list-item-title">
                          {st.subjectCode} · {st.subjectName}
                        </span>
                        {st.isComplete && <span className="badge badge-olive">Done</span>}
                      </div>
                      <div className="ui-list-item-meta tabular-nums">
                        {st.remainingLectures} lec
                        {goal.includeDpps ? ` · ${st.remainingDpps} DPP` : ''}
                        {goal.includePyqs && st.remainingPyqs > 0 ? ` · ${st.remainingPyqs} PYQ` : ''}
                        {goal.includeTests && (st.remainingTests ?? 0) > 0
                          ? ` · ${st.remainingTests} ${st.remainingTests === 1 ? 'test' : 'tests'}`
                          : ''}
                        {' · '}
                        {formatHoursWithPace(st.remainingMinutes, st.remainingAdjustedMinutes, pace)} left
                        {st.requiredMinutesPerDay !== undefined && !st.isComplete
                          ? ` · need ${formatMinutes(st.requiredMinutesPerDay)}/day`
                          : ''}
                        {st.projectedFinishDate && !st.isComplete && !st.targetDate
                          ? ` · est. ${st.projectedFinishDate}`
                          : ''}
                      </div>
                    </div>

                    <div className="flex-row gap-2" style={{ alignItems: 'center' }}>
                      <span className="font-mono-tech text-dim" style={{ fontSize: '10px' }}>
                        Target:
                      </span>
                      <div style={{ width: '142px' }}>
                        <FieldInput
                          type="date"
                          value={perSubjDate}
                          min={today}
                          disabled={busy}
                          aria-label={`Target date for ${st.subjectName}`}
                          onChange={(e) =>
                            void onPatchGoal({
                              subjectTargetDates: {
                                [st.subjectId]: e.target.value || null,
                              },
                            })
                          }
                        />
                      </div>
                      {perSubjDate && (
                        <ActionButton
                          size="sm"
                          variant="ghost"
                          disabled={busy}
                          onClick={() =>
                            void onPatchGoal({
                              subjectTargetDates: { [st.subjectId]: null },
                            })
                          }
                          title="Clear subject target date"
                          aria-label={`Clear target date for ${st.subjectName}`}
                        >
                          <X size={12} />
                        </ActionButton>
                      )}
                      <ActionButton
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        onClick={() => handleRemoveSubject(st.subjectId)}
                        title="Remove from active study list"
                        aria-label={`Remove ${st.subjectName} from active list`}
                      >
                        <X size={13} />
                      </ActionButton>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </SurfaceCard>
  );
};
