import React from 'react';
import { ActionButton, FieldInput } from '../ui';
import { Check, ChevronDown, KeyRound } from 'lucide-react';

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
  ggKeyDraft: string;
  ggSaved: boolean;
  ttTokenDraft: string;
  ttSaved: boolean;
  busy: string | null;
  onApplyStarterTrio: () => void;
  onClearSubjects: () => void;
  onToggleSubjectId: (id: string) => void;
  onGgKeyDraftChange: (value: string) => void;
  onSaveGgKey: () => void;
  onTtTokenDraftChange: (value: string) => void;
  onSaveTtToken: () => void;
}

export const IntegrationsStep: React.FC<IntegrationsStepProps> = ({
  titleId,
  candidateSubjects,
  selectedSubjectIds,
  ggKeyDraft,
  ggSaved,
  ttTokenDraft,
  ttSaved,
  busy,
  onApplyStarterTrio,
  onClearSubjects,
  onToggleSubjectId,
  onGgKeyDraftChange,
  onSaveGgKey,
  onTtTokenDraftChange,
  onSaveTtToken,
}) => (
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
      <div className="field-label">Optional sync integrations</div>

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

      <details className="onboarding-disclosure">
        <summary>
          <span className="flex-row gap-2">
            <KeyRound size={13} aria-hidden="true" />
            Legacy: GATE Grind Direct Sync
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
                onChange={(e) => onGgKeyDraftChange(e.target.value)}
              />
            </div>
            <ActionButton
              size="sm"
              variant="primary"
              disabled={busy !== null || !ggKeyDraft.trim()}
              onClick={onSaveGgKey}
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
                onChange={(e) => onTtTokenDraftChange(e.target.value)}
              />
            </div>
            <ActionButton
              size="sm"
              variant="primary"
              disabled={busy !== null || !ttTokenDraft.trim()}
              onClick={onSaveTtToken}
            >
              {busy === 'tt' ? 'Saving...' : 'Save to .env'}
            </ActionButton>
          </div>
        </div>
      </details>
    </div>
  </div>
);
