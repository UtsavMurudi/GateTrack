import React from 'react';
import { ActionButton } from '../ui';
import { Check } from 'lucide-react';

export interface CandidateSubjectOption {
  id: string;
  code: string;
  name: string;
  meta: string;
}

export interface IntegrationsStepProps {
  titleId: string;
  candidateSubjects: CandidateSubjectOption[];
  selectedSubjectIds: string[];
  onApplyStarterTrio: () => void;
  onClearSubjects: () => void;
  onToggleSubjectId: (id: string) => void;
}

export const IntegrationsStep: React.FC<IntegrationsStepProps> = ({
  titleId,
  candidateSubjects,
  selectedSubjectIds,
  onApplyStarterTrio,
  onClearSubjects,
  onToggleSubjectId,
}) => (
  <div key="step-2" className="onboarding-step-content">
    <div>
      <h1 id={titleId} className="onboarding-title">
        {candidateSubjects.length > 0
          ? 'Pick 2–3 starter subjects'
          : 'Study tracking works offline'}
      </h1>
      <p className="onboarding-subtitle">
        {candidateSubjects.length > 0
          ? 'Your daily queue interleaves only your active subjects so you never feel buried under the full syllabus.'
          : 'Use the built-in stopwatch from the top bar or inside any Timetable block to track every study session.'}
      </p>
    </div>

    {candidateSubjects.length > 0 && (
      <div className="flex-col gap-2">
        <div className="flex-between flex-wrap gap-2">
          <span className="badge badge-cobalt tabular-nums">
            {selectedSubjectIds.length} active selected
          </span>
          <div className="flex-row gap-2">
            <ActionButton size="sm" variant="ghost" onClick={onApplyStarterTrio}>
              Starter trio (EM · DL · PDS)
            </ActionButton>
            {selectedSubjectIds.length > 0 && (
              <ActionButton size="sm" variant="ghost" onClick={onClearSubjects}>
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
                onClick={() => onToggleSubjectId(subj.id)}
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
      <div className="field-label">Built-in tools &amp; PDFs</div>

      <div
        className="font-mono-tech text-dim"
        style={{
          padding: '10px 12px',
          border: '1px solid var(--border-subtle)',
          borderRadius: 'var(--radius-panel)',
          fontSize: '11.5px',
          lineHeight: 1.5,
        }}
      >
        Official <strong>GATE Overflow PDFs</strong> (CSE, DA, EC, EE, ME, CE, IN, CH + General Aptitude) can be fetched in one click after setup under <strong>Settings → PYQ Library</strong>.
      </div>
    </div>
  </div>
);
