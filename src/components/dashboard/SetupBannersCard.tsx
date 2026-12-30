import React from 'react';
import { formatDateShort } from '@/utils/format';
import { ActionButton, PanelFrame, StatusDot, SurfaceCard } from '../ui';
import { ArrowRight, BookOpen, Play, Sparkles, Upload, X } from 'lucide-react';

export interface SetupChecklistStepItem {
  title: string;
  desc: string;
  actionLabel: string;
  done: boolean;
  optional?: boolean;
  onClick: () => void;
}

export interface SetupBannersCardProps {
  isEmpty: boolean;
  showCompactChecklist: boolean;
  examDate: string;
  daysRemaining: number;
  checklistSteps: SetupChecklistStepItem[];
  completedCount: number;
  busyAction?: string | null;
  onOpenOnboarding: () => void;
  onSeedTemplate: () => Promise<void>;
  onLoadDemo: () => Promise<void>;
  onOpenWalkthroughs: () => void;
  onOpenSyncModal: () => void;
  onDismissChecklist: () => Promise<void>;
}

export const SetupBannersCard: React.FC<SetupBannersCardProps> = ({
  isEmpty,
  showCompactChecklist,
  examDate,
  daysRemaining,
  checklistSteps,
  completedCount,
  busyAction,
  onOpenOnboarding,
  onSeedTemplate,
  onLoadDemo,
  onOpenWalkthroughs,
  onOpenSyncModal,
  onDismissChecklist,
}) => (
  <>
    {isEmpty && (
      <SurfaceCard
        code="FIRST-LAUNCH SETUP"
        title="Start your local GATE workbench"
        status="amber"
        headerRight={
          <div className="flex-row gap-2 flex-wrap">
            <button
              type="button"
              className="btn-pop"
              onClick={onOpenOnboarding}
              style={{ padding: '7px 14px', fontSize: '12px' }}
            >
              <Play size={12} aria-hidden="true" />
              Launch Setup Wizard
            </button>
            <ActionButton
              variant="primary"
              size="sm"
              status="olive"
              disabled={busyAction !== null}
              onClick={() => void onSeedTemplate()}
            >
              <BookOpen size={13} aria-hidden="true" />
              {busyAction === 'seed' ? 'Loading...' : 'Load CS/IT Template'}
            </ActionButton>
            <ActionButton
              size="sm"
              disabled={busyAction !== null}
              onClick={() => void onLoadDemo()}
            >
              <Sparkles size={13} aria-hidden="true" />
              {busyAction === 'demo' ? 'Loading Demo...' : 'Try Demo'}
            </ActionButton>
            <ActionButton size="sm" variant="ghost" onClick={onOpenWalkthroughs}>
              Browse Walkthroughs
            </ActionButton>
            <ActionButton size="sm" variant="ghost" onClick={onOpenSyncModal}>
              <Upload size={13} aria-hidden="true" />
              Paste / JSON
            </ActionButton>
          </div>
        }
      >
        <PanelFrame padding="md" className="flex-col gap-3">
          <div className="feedback-callout" style={{ display: 'flex', alignItems: 'flex-start', gap: '10px', fontSize: '13px', lineHeight: 1.55 }}>
            <StatusDot color="cobalt" />
            <span>
              Your clean workspace targets <strong>{formatDateShort(examDate)}</strong> ({daysRemaining}d left). Zero cloud accounts, zero hidden fake data — pick a starting path in ~45 seconds with the Setup Wizard, load the sanitized 11-subject CS/IT catalog, or explore with a wipeable Demo Workspace.
            </span>
          </div>
          <div className="grid-2">
            {checklistSteps.map((step) => (
              <div
                key={step.title}
                className={`ui-list-item ${step.done ? 'ui-list-item-done' : ''}`}
              >
                <div className="flex-row gap-2 flex-1" style={{ alignItems: 'flex-start' }}>
                  <StatusDot color={step.done ? 'olive' : step.optional ? 'cobalt' : 'amber'} />
                  <div className="flex-1">
                    <div className="ui-list-item-title">{step.title}</div>
                    <div className="ui-list-item-meta">{step.desc}</div>
                  </div>
                </div>
                <ActionButton size="sm" variant="ghost" disabled={busyAction !== null} onClick={step.onClick}>
                  {step.actionLabel}
                  <ArrowRight size={12} aria-hidden="true" />
                </ActionButton>
              </div>
            ))}
          </div>
        </PanelFrame>
      </SurfaceCard>
    )}

    {showCompactChecklist && (
      <SurfaceCard
        code="GETTING STARTED"
        title={`Setup Checklist · ${completedCount}/${checklistSteps.length} complete`}
        status="cobalt"
        headerRight={
          <div className="flex-row gap-2 flex-wrap">
            <ActionButton size="sm" variant="ghost" onClick={onOpenOnboarding}>
              <Play size={12} aria-hidden="true" />
              Replay Wizard
            </ActionButton>
            <ActionButton
              size="sm"
              variant="ghost"
              aria-label="Dismiss setup checklist"
              onClick={() => void onDismissChecklist()}
            >
              <X size={13} aria-hidden="true" />
              Dismiss
            </ActionButton>
          </div>
        }
      >
        <PanelFrame padding="sm" className="flex-col gap-2">
          <div className="grid-2">
            {checklistSteps.map((step) => (
              <div
                key={step.title}
                className={`ui-list-item ${step.done ? 'ui-list-item-done' : ''}`}
                style={{ padding: '9px 12px' }}
              >
                <div className="flex-row gap-2 flex-1" style={{ alignItems: 'flex-start', minWidth: 0 }}>
                  <StatusDot color={step.done ? 'olive' : step.optional ? 'cobalt' : 'amber'} />
                  <div className="flex-1" style={{ minWidth: 0 }}>
                    <div className="ui-list-item-title">{step.title}</div>
                    <div className="ui-list-item-meta">{step.desc}</div>
                  </div>
                </div>
                {!step.done && (
                  <ActionButton size="sm" variant="ghost" disabled={busyAction !== null} onClick={step.onClick}>
                    {step.actionLabel}
                  </ActionButton>
                )}
              </div>
            ))}
          </div>
        </PanelFrame>
      </SurfaceCard>
    )}
  </>
);
