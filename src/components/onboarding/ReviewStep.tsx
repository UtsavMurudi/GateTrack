import React from 'react';
import { formatDateShort, formatMinutes } from '@/utils/format';
import { WALKTHROUGHS } from '@/data/walkthroughs';
import type { ThemeMode } from '@/utils/theme';
import { StatusDot } from '../ui';
import type { StartPath } from './StartPathStep';

export interface ReviewStepProps {
  titleId: string;
  startPath: StartPath;
  templateSubjectCount: number;
  existingSubjectCount: number;
  selectedCodes: string[];
  examDate: string;
  examDateValid: boolean;
  daysLeft: number | null;
  weekdayMin: number;
  weekendMin: number;
  goalModeLabel: string;
  ggSaved: boolean;
  ttSaved: boolean;
  timezoneOffset: string;
  themeMode: ThemeMode;
  startGuidedTour: boolean;
  onStartGuidedTourChange: (value: boolean) => void;
}

export const ReviewStep: React.FC<ReviewStepProps> = ({
  titleId,
  startPath,
  templateSubjectCount,
  existingSubjectCount,
  selectedCodes,
  examDate,
  examDateValid,
  daysLeft,
  weekdayMin,
  weekendMin,
  goalModeLabel,
  ggSaved,
  ttSaved,
  timezoneOffset,
  themeMode,
  startGuidedTour,
  onStartGuidedTourChange,
}) => (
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
            ? `${templateSubjectCount || 11} GATE CS/IT subjects`
            : startPath === 'keep'
              ? `${existingSubjectCount} existing subject${existingSubjectCount === 1 ? '' : 's'}`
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
          ? `Clicking Open Today's Plan takes you straight to your ${selectedCodes[0]} block${startGuidedTour ? ' and starts the interactive one-by-one feature walkthrough' : ''}.`
          : startPath === 'blank'
            ? `Launching opens your clean workbench${startGuidedTour ? ' and walks you through every tool step by step so nothing is hidden' : ''}.`
            : `Launching opens your Dashboard${startGuidedTour ? ' and walks you through every day-to-day action one by one' : ''}.`}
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
          onChange={(e) => onStartGuidedTourChange(e.target.checked)}
        />
        <span>Start one-by-one guided walkthrough right after launching (all {WALKTHROUGHS.length} tours)</span>
      </label>
    </div>
  </div>
);
