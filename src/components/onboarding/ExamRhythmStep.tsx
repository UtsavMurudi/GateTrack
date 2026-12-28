import React from 'react';
import type { TimetableGoalMode } from '@shared/types';
import type { ThemeMode } from '@/utils/theme';
import { ActionButton, FieldInput, RangeSlider, ThemeSwitch } from '../ui';

const RHYTHM_PRESETS = [
  { key: 'light', label: 'Light · 2.5h / 4h', weekdayMin: 150, weekendMin: 240 },
  { key: 'balanced', label: 'Balanced · 4h / 6h', weekdayMin: 240, weekendMin: 360 },
  { key: 'intense', label: 'Intense · 6h / 8h', weekdayMin: 360, weekendMin: 480 },
] as const;

export interface ExamRhythmStepProps {
  titleId: string;
  examDate: string;
  timezoneOffset: string;
  browserOffset: string;
  daysLeft: number | null;
  phaseName: string;
  weekdayMin: number;
  weekendMin: number;
  goalMode: TimetableGoalMode;
  themeMode: ThemeMode;
  onExamDateChange: (value: string) => void;
  onTimezoneOffsetChange: (value: string) => void;
  onWeekdayMinChange: (value: number) => void;
  onWeekendMinChange: (value: number) => void;
  onGoalModeChange: (value: TimetableGoalMode) => void;
  onThemeChange: (mode: ThemeMode) => void;
}

export const ExamRhythmStep: React.FC<ExamRhythmStepProps> = ({
  titleId,
  examDate,
  timezoneOffset,
  browserOffset,
  daysLeft,
  phaseName,
  weekdayMin,
  weekendMin,
  goalMode,
  themeMode,
  onExamDateChange,
  onTimezoneOffsetChange,
  onWeekdayMinChange,
  onWeekendMinChange,
  onGoalModeChange,
  onThemeChange,
}) => (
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
          onChange={(e) => onExamDateChange(e.target.value)}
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
          onChange={(e) => onTimezoneOffsetChange(e.target.value)}
          placeholder="+0530"
          hint="Used for daily cutoffs & TickTick sync"
        />
        {browserOffset !== timezoneOffset && (
          <div style={{ marginTop: '8px' }}>
            <ActionButton
              size="sm"
              variant="ghost"
              onClick={() => onTimezoneOffsetChange(browserOffset)}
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
                onWeekdayMinChange(preset.weekdayMin);
                onWeekendMinChange(preset.weekendMin);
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
          onChange={(v) => onWeekdayMinChange(Math.round(v * 60))}
          label="Weekday Capacity"
          valueDisplay={`${(weekdayMin / 60).toFixed(1)}h`}
          accentColor="cobalt"
        />
        <RangeSlider
          min={2}
          max={12}
          step={0.5}
          value={+(weekendMin / 60).toFixed(1)}
          onChange={(v) => onWeekendMinChange(Math.round(v * 60))}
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
              onClick={() => onGoalModeChange(m.key)}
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
);
