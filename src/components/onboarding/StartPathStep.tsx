import React from 'react';
import type { GateBranchCode } from '@shared/types';
import { ActionButton } from '../ui';
import { BookOpen, Check, ShieldCheck, Sparkles, Upload } from 'lucide-react';

export type StartPath = 'keep' | 'template' | 'demo' | 'blank';

const BRANCH_OPTIONS: Array<{ code: GateBranchCode; label: string }> = [
  { code: 'CSE', label: 'CSE — CS & IT' },
  { code: 'DA', label: 'DA — Data Science & AI' },
  { code: 'EC', label: 'EC — Electronics & Comm.' },
  { code: 'EE', label: 'EE — Electrical Engg.' },
  { code: 'ME', label: 'ME — Mechanical Engg.' },
  { code: 'CE', label: 'CE — Civil Engg.' },
  { code: 'IN', label: 'IN — Instrumentation' },
  { code: 'CH', label: 'CH — Chemical Engg.' },
  { code: 'OTHER', label: 'Other / Auto-from-PDF' },
];

export interface StartPathStepProps {
  titleId: string;
  hasExisting: boolean;
  existingSubjectCount: number;
  startPath: StartPath;
  primaryBranch?: GateBranchCode;
  secondaryBranch?: string;
  onPrimaryBranchChange?: (code: GateBranchCode) => void;
  onSecondaryBranchChange?: (code: string) => void;
  templateTotals: {
    subjects: number;
    chapters: number;
    lectures: number;
    dpps: number;
    tests: number;
  };
  busy: string | null;
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  onSelectPath: (next: StartPath) => void;
  onRestoreBackupFile: (e: React.ChangeEvent<HTMLInputElement>) => void;
}

export const StartPathStep: React.FC<StartPathStepProps> = ({
  titleId,
  hasExisting,
  existingSubjectCount,
  startPath,
  primaryBranch = 'CSE',
  secondaryBranch = '',
  onPrimaryBranchChange,
  onSecondaryBranchChange,
  templateTotals,
  busy,
  fileInputRef,
  onSelectPath,
  onRestoreBackupFile,
}) => (
  <div key="step-0" className="onboarding-step-content">
    <div className="blueprint-panel onboarding-hero-strip">
      <div className="flex-between flex-wrap gap-2">
        <div>
          <h2 id={titleId} className="onboarding-title">
            Welcome to GateTrack
          </h2>
          <p className="onboarding-subtitle">
            GATE Command Center — private study workbench with adaptive timetable, FSRS revision, PYQs &amp; effort rings. Takes ~45 seconds.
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
          onClick={() => onSelectPath('keep')}
        >
          <div className="flex-1">
            <div className="onboarding-path-title">
              Keep my existing workspace
              <span className="badge badge-cobalt">Current</span>
            </div>
            <div className="onboarding-path-desc">
              Preserves your {existingSubjectCount} loaded subject{existingSubjectCount === 1 ? '' : 's'} and progress while updating exam date, pace, and starter queue.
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
        onClick={() => onSelectPath('template')}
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
        onClick={() => onSelectPath('demo')}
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
        onClick={() => onSelectPath('blank')}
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

    {onPrimaryBranchChange && (
      <div className="grid-2" style={{ gap: '10px', marginBottom: '4px' }}>
        <label className="flex-col gap-1">
          <span className="field-label">Primary GATE Branch</span>
          <select
            className="field-select"
            value={primaryBranch}
            onChange={(e) => onPrimaryBranchChange(e.target.value as GateBranchCode)}
          >
            {BRANCH_OPTIONS.map((b) => (
              <option key={b.code} value={b.code}>
                {b.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex-col gap-1">
          <span className="field-label">Secondary Paper (Optional)</span>
          <select
            className="field-select"
            value={secondaryBranch}
            onChange={(e) => onSecondaryBranchChange?.(e.target.value)}
          >
            <option value="">None (single paper)</option>
            {BRANCH_OPTIONS.filter((b) => b.code !== primaryBranch && b.code !== 'OTHER').map((b) => (
              <option key={b.code} value={b.code}>
                + {b.label}
              </option>
            ))}
          </select>
        </label>
      </div>
    )}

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
          onChange={onRestoreBackupFile}
        />
      </div>
    )}
  </div>
);
