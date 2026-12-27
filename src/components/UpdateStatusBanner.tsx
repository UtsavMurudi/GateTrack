import React from 'react';
import type { UpdateCheckStatus, UpdateJobStatus } from '@shared/types';
import { ActionButton } from './ui';
import { ArrowUpCircle, Download, ExternalLink, RefreshCw } from 'lucide-react';

export interface UpdateStatusBannerProps {
  updateStatus: UpdateCheckStatus | null;
  updateJob: UpdateJobStatus;
  updatingTarget: string | null;
  startingUpdate: boolean;
  updatePollStuck: boolean;
  dismissedUpdateVersion: string | null;
  onApplyUpdate: () => void;
  onDismissUpdateError: () => void;
  onDismissUpdateBanner: (version: string) => void;
}

export const UpdateStatusBanner: React.FC<UpdateStatusBannerProps> = ({
  updateStatus,
  updateJob,
  updatingTarget,
  startingUpdate,
  updatePollStuck,
  dismissedUpdateVersion,
  onApplyUpdate,
  onDismissUpdateError,
  onDismissUpdateBanner,
}) => {
  if (updatingTarget || startingUpdate) {
    return (
      <div
        className="ui-alert ui-alert-info flex-between flex-wrap gap-3"
        role="status"
        aria-live="polite"
        data-testid="update-progress-banner"
        style={{ marginBottom: '12px', alignItems: 'center' }}
      >
        <div className="flex-row gap-2" style={{ alignItems: 'center', flex: '1 1 280px' }}>
          <RefreshCw size={15} className="spin" aria-hidden="true" style={{ flexShrink: 0 }} />
          <div style={{ fontSize: '12px', lineHeight: 1.45 }}>
            <strong>Updating to v{updatingTarget ?? updateJob.targetVersion ?? updateStatus?.latestVersion}…</strong>{' '}
            <span style={{ opacity: 0.9 }}>
              {updateJob.message ?? 'Downloading and installing latest version.'}
            </span>
          </div>
        </div>
        <div className="flex-row gap-2" style={{ alignItems: 'center', flexShrink: 0 }}>
          <span className="badge badge-neutral" style={{ fontSize: '10px', textTransform: 'uppercase' }}>
            {updateJob.state.replace('_', ' ')}
          </span>
          {updatePollStuck && (
            <ActionButton
              size="sm"
              variant="ghost"
              onClick={onDismissUpdateError}
            >
              Stop waiting
            </ActionButton>
          )}
        </div>
      </div>
    );
  }

  if (updateJob.state === 'error') {
    return (
      <div
        className="ui-alert ui-alert-danger flex-between flex-wrap gap-3"
        role="alert"
        data-testid="update-error-banner"
        style={{ marginBottom: '12px', alignItems: 'center' }}
      >
        <div style={{ fontSize: '12px', lineHeight: 1.45, flex: '1 1 280px' }}>
          <strong>Update failed</strong>
          <div style={{ marginTop: '2px' }}>
            {updateJob.error ?? updateJob.message ?? 'Something went wrong during the update.'}
          </div>
        </div>
        <div className="flex-row gap-2" style={{ alignItems: 'center', flexShrink: 0 }}>
          {updateStatus?.releaseUrl && (
            <a
              className="action-btn action-btn-sm action-btn-ghost"
              href={updateStatus.releaseUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              <span>Release page</span>
              <ExternalLink size={12} aria-hidden="true" />
            </a>
          )}
          <ActionButton
            size="sm"
            variant="ghost"
            onClick={onDismissUpdateError}
          >
            Dismiss
          </ActionButton>
        </div>
      </div>
    );
  }

  if (
    updateStatus?.updateAvailable &&
    updateStatus.latestVersion &&
    dismissedUpdateVersion !== updateStatus.latestVersion
  ) {
    return (
      <div
        className="ui-alert ui-alert-info flex-between flex-wrap gap-3"
        role="status"
        aria-live="polite"
        data-testid="update-available-banner"
        style={{ marginBottom: '12px', alignItems: 'center' }}
      >
        <div className="flex-row gap-2" style={{ alignItems: 'flex-start', flex: '1 1 280px' }}>
          <ArrowUpCircle size={16} aria-hidden="true" style={{ flexShrink: 0, marginTop: '2px' }} />
          <div style={{ fontSize: '12px', lineHeight: 1.45 }}>
            <strong>Update available: v{updateStatus.latestVersion}</strong>{' '}
            <span style={{ opacity: 0.85 }}>(running v{updateStatus.currentVersion})</span>
            <div style={{ opacity: 0.9, marginTop: '2px' }}>
              {updateStatus.autoUpdateSupported
                ? 'Click Update Now to install and restart automatically — your server/data and .env stay intact.'
                : 'Re-run install.ps1, download the new portable zip, or run git pull — your server/data and .env stay intact.'}
            </div>
          </div>
        </div>
        <div className="flex-row gap-2" style={{ alignItems: 'center', flexShrink: 0 }}>
          {updateStatus.autoUpdateSupported && (
            <ActionButton
              size="sm"
              variant="primary"
              onClick={onApplyUpdate}
            >
              <Download size={12} aria-hidden="true" />
              <span>Update Now</span>
            </ActionButton>
          )}
          <a
            className={
              updateStatus.autoUpdateSupported
                ? 'action-btn action-btn-ghost action-btn-sm'
                : 'action-btn action-btn-primary action-btn-sm'
            }
            href={updateStatus.releaseUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            <span>Release notes</span>
            <ExternalLink size={12} aria-hidden="true" />
          </a>
          <ActionButton
            size="sm"
            variant="ghost"
            aria-label="Dismiss update banner"
            onClick={() => onDismissUpdateBanner(updateStatus.latestVersion!)}
          >
            Dismiss
          </ActionButton>
        </div>
      </div>
    );
  }

  return null;
};
