import React, { useEffect, useRef, useState } from 'react';
import type {
  AppMeta,
  BackupInfo,
  BackupVerificationResult,
  DiagnosticsReport,
  UpdateCheckStatus,
} from '@shared/types';
import { api } from '@/utils/api';
import { formatLocalDateTime } from '@/utils/format';
import { ActionButton, ConfirmModal, PanelFrame, StatusDot, SurfaceCard } from '../ui';
import { Database, Download, Sparkles, Trash2, Upload } from 'lucide-react';

export interface BackupsDiagnosticsCardProps {
  meta: AppMeta;
  backups: BackupInfo[];
  diagnostics: DiagnosticsReport | null;
  healthInfo: {
    version?: string;
    gitSha?: string | null;
    startedAt?: string;
    distServerMtime?: string | null;
  } | null;
  updateStatus: UpdateCheckStatus | null;
  backupBusy: boolean;
  restoreBusy: boolean;
  onCreateBackup: () => Promise<void>;
  onDownloadJson: () => Promise<void>;
  onRestoreServerBackup: (filename: string) => Promise<void>;
  onDataChanged: () => Promise<void>;
  onRefresh: () => Promise<void>;
  onLoadDemo: () => Promise<void>;
  onWipeDemo: () => Promise<void>;
  onNotify: (message: string, tone?: 'olive' | 'amber' | 'cobalt' | 'red') => void;
}

export const BackupsDiagnosticsCard: React.FC<BackupsDiagnosticsCardProps> = ({
  meta,
  backups,
  diagnostics,
  healthInfo,
  updateStatus,
  backupBusy,
  restoreBusy,
  onCreateBackup,
  onDownloadJson,
  onRestoreServerBackup,
  onDataChanged,
  onRefresh,
  onLoadDemo,
  onWipeDemo,
  onNotify,
}) => {
  const [verifyResult, setVerifyResult] = useState<BackupVerificationResult | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [restoringFile, setRestoringFile] = useState(false);
  const [pendingRestoreFile, setPendingRestoreFile] = useState<{
    name: string;
    data: Record<string, unknown>;
  } | null>(null);
  const [wipeConfirmOpen, setWipeConfirmOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const restoreFileInFlightRef = useRef(false);

  useEffect(() => {
    if (diagnostics?.latestBackup) setVerifyResult(diagnostics.latestBackup);
  }, [diagnostics?.latestBackup]);

  const handleVerifyBackup = async (filename?: string) => {
    setVerifying(true);
    try {
      const res = await api.post<{ result: BackupVerificationResult }>(
        '/settings/backups/verify',
        filename ? { filename } : {},
      );
      setVerifyResult(res.result);
      onNotify(
        res.result.valid
          ? `Backup verified OK: ${res.result.filename} (${res.result.subjectsCount ?? 0} subjects).`
          : `Backup verification failed: ${res.result.error ?? 'Unknown error'}`,
        res.result.valid ? 'olive' : 'red',
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Verification failed.', 'red');
    } finally {
      setVerifying(false);
    }
  };

  const handleRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (restoreFileInFlightRef.current || restoreBusy) {
      e.target.value = '';
      return;
    }
    try {
      const text = await file.text();
      const data = JSON.parse(text) as Record<string, unknown>;
      setPendingRestoreFile({ name: file.name, data });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Invalid backup JSON file.', 'red');
    } finally {
      e.target.value = '';
    }
  };

  const confirmRestoreFile = async () => {
    if (!pendingRestoreFile || restoreFileInFlightRef.current || restoreBusy) return;
    restoreFileInFlightRef.current = true;
    const { name, data } = pendingRestoreFile;
    setPendingRestoreFile(null);
    setRestoringFile(true);
    try {
      await api.post('/sync/restore', { data });
      await Promise.all([onRefresh(), onDataChanged()]);
      onNotify(`Restored workspace from ${name}.`, 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Invalid backup JSON file.', 'red');
    } finally {
      restoreFileInFlightRef.current = false;
      setRestoringFile(false);
    }
  };

  const anyRestoreBusy = restoreBusy || restoringFile;

  return (
    <>
      <div data-tour="set-backups-card">
        <SurfaceCard
          code="BACKUPS & WORKSPACE"
          title="JSON Backup, Restore & Demo Toggle"
          status={meta.isDemo ? 'amber' : 'olive'}
        >
          <div className="flex-row gap-2 flex-wrap">
            <button
              type="button"
              className="btn-rect hit-expand"
              onClick={() => void onCreateBackup()}
              disabled={backupBusy || anyRestoreBusy}
            >
              <Database size={12} style={{ marginRight: '6px', verticalAlign: '-2px' }} />
              Create Server Backup
            </button>
            <button
              type="button"
              className="btn-rect hit-expand"
              onClick={() => void onDownloadJson()}
            >
              <Download size={12} style={{ marginRight: '6px', verticalAlign: '-2px' }} />
              Export JSON Backup
            </button>
            <button
              type="button"
              className="btn-rect hit-expand"
              disabled={anyRestoreBusy}
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload size={12} style={{ marginRight: '6px', verticalAlign: '-2px' }} />
              {restoringFile ? 'Restoring…' : 'Restore JSON File'}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json"
              style={{ display: 'none' }}
              onChange={(e) => void handleRestoreFile(e)}
            />
            <div style={{ marginLeft: 'auto' }} className="flex-row gap-2 flex-wrap">
              <ActionButton
                size="sm"
                variant="primary"
                disabled={anyRestoreBusy}
                onClick={() => {
                  void onLoadDemo().finally(() => {
                    void onDataChanged();
                  });
                }}
              >
                <Sparkles size={12} />
                Load Demo Workspace
              </ActionButton>
              <ActionButton size="sm" variant="danger" disabled={anyRestoreBusy} onClick={() => setWipeConfirmOpen(true)}>
                <Trash2 size={12} />
                Wipe Workspace
              </ActionButton>
            </div>
          </div>

          {backups.length > 0 && (
            <PanelFrame padding="sm">
              <div className="flex-col gap-1">
                {backups.slice(0, 6).map((b) => (
                  <div key={b.filename} className="ui-list-item" style={{ padding: '8px 10px' }}>
                    <div>
                      <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
                        <span className="font-mono-tech text-bright" style={{ fontSize: '12px' }}>
                          {b.filename}
                        </span>
                        {b.retentionTier && (
                          <span className="badge badge-neutral" style={{ fontSize: '9px', padding: '1px 6px' }}>
                            {b.retentionTier.toUpperCase()}
                          </span>
                        )}
                      </div>
                      <div className="ui-list-item-meta">
                        {formatLocalDateTime(b.createdAt)} · {Math.round(b.sizeBytes / 1024)} KB
                      </div>
                    </div>
                    <div className="flex-row gap-1">
                      <ActionButton
                        size="sm"
                        variant="ghost"
                        className="hit-expand"
                        disabled={verifying}
                        onClick={() => void handleVerifyBackup(b.filename)}
                      >
                        Verify
                      </ActionButton>
                      <ActionButton
                        size="sm"
                        variant="ghost"
                        className="hit-expand"
                        disabled={anyRestoreBusy}
                        onClick={() => void onRestoreServerBackup(b.filename)}
                      >
                        Restore
                      </ActionButton>
                    </div>
                  </div>
                ))}
              </div>
            </PanelFrame>
          )}

          {diagnostics && (
            <PanelFrame padding="sm" className="flex-col gap-2">
              <div className="flex-between flex-wrap gap-2">
                <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center', minWidth: 0 }}>
                  <StatusDot
                    color={
                      diagnostics.orphans.revisions +
                        diagnostics.orphans.timetableBlocks +
                        diagnostics.orphans.ticktickSessions >
                      0
                        ? 'amber'
                        : diagnostics.latestBackup && !diagnostics.latestBackup.valid
                          ? 'red'
                          : 'olive'
                    }
                  />
                  <strong style={{ fontSize: '12px' }}>Data Integrity &amp; Diagnostics</strong>
                  <span
                    className="badge badge-neutral"
                    style={{ fontSize: '9px', whiteSpace: 'normal', maxWidth: '100%' }}
                  >
                    {diagnostics.retentionPolicy}
                  </span>
                </div>
                <ActionButton
                  size="sm"
                  variant="ghost"
                  disabled={verifying || backups.length === 0}
                  onClick={() => void handleVerifyBackup()}
                >
                  Self-Test Latest Backup
                </ActionButton>
              </div>
              <div className="grid-2 font-mono-tech tabular-nums" style={{ fontSize: '11px', gap: '8px' }}>
                <div className="ui-list-item" style={{ padding: '8px 10px' }}>
                  <span className="text-muted">DB Size / Node</span>
                  <span className="text-bright">
                    {Math.max(1, Math.round(diagnostics.dbSizeBytes / 1024))} KB · {diagnostics.nodeVersion}
                  </span>
                </div>
                <div className="ui-list-item" style={{ padding: '8px 10px' }}>
                  <span className="text-muted">Records</span>
                  <span className="text-bright">
                    {diagnostics.counts.subjects} subj · {diagnostics.counts.lectures} lec · {diagnostics.counts.revisions} rev
                  </span>
                </div>
                <div className="ui-list-item" style={{ padding: '8px 10px' }}>
                  <span className="text-muted">Orphan Checks</span>
                  <span
                    className={
                      diagnostics.orphans.revisions +
                        diagnostics.orphans.timetableBlocks +
                        diagnostics.orphans.ticktickSessions >
                      0
                        ? 'text-amber'
                        : 'text-olive'
                    }
                  >
                    {diagnostics.orphans.revisions} rev · {diagnostics.orphans.timetableBlocks} blk ·{' '}
                    {diagnostics.orphans.ticktickSessions} tt
                  </span>
                </div>
                <div className="ui-list-item" style={{ padding: '8px 10px' }}>
                  <span className="text-muted">Last Syncs</span>
                  <span className="text-bright">
                    GG: {diagnostics.syncFreshness.lastGateGrindSyncAt ? formatLocalDateTime(diagnostics.syncFreshness.lastGateGrindSyncAt) : 'never'} ·{' '}
                    TT: {diagnostics.syncFreshness.lastTickTickSyncAt ? formatLocalDateTime(diagnostics.syncFreshness.lastTickTickSyncAt) : 'never'}
                  </span>
                </div>
                {healthInfo && (
                  <div className="ui-list-item flex-between flex-wrap gap-2" style={{ padding: '8px 10px', gridColumn: '1 / -1', alignItems: 'center' }}>
                    <span className="text-muted">Running Build</span>
                    <span className="text-bright tabular-nums">
                      v{healthInfo.version ?? '—'}
                      {healthInfo.gitSha ? ` · ${healthInfo.gitSha}` : ''}
                      {updateStatus ? ` · ${updateStatus.installMode === 'git' ? 'source' : 'portable'}` : ''}
                      {healthInfo.distServerMtime ? ` · built ${formatLocalDateTime(healthInfo.distServerMtime)}` : ''}
                    </span>
                  </div>
                )}
              </div>
              {verifyResult && (
                <div className="font-mono-tech text-dim" style={{ fontSize: '10.5px' }}>
                  Latest backup self-test:{' '}
                  <strong className={verifyResult.valid ? 'text-olive' : 'text-red'}>
                    {verifyResult.valid ? 'PASS' : 'FAIL'}
                  </strong>{' '}
                  · {verifyResult.filename}
                  {verifyResult.valid
                    ? ` (${verifyResult.subjectsCount ?? 0} subj, ${verifyResult.lecturesCount ?? 0} lec, ${verifyResult.revisionsCount ?? 0} rev)`
                    : ` (${verifyResult.error})`}
                </div>
              )}
              {(diagnostics.logTails.serverErr.length > 0 ||
                diagnostics.logTails.autostart.length > 0 ||
                diagnostics.logTails.server.length > 0) && (
                <details>
                  <summary className="font-mono-tech text-muted" style={{ fontSize: '11px', cursor: 'pointer' }}>
                    Recent Server &amp; Autostart Logs
                  </summary>
                  <div className="flex-col gap-2" style={{ marginTop: '8px' }}>
                    {([
                      ['server.err.log', diagnostics.logTails.serverErr],
                      ['autostart.log', diagnostics.logTails.autostart],
                      ['server.log', diagnostics.logTails.server],
                    ] as const)
                      .filter(([, lines]) => lines.length > 0)
                      .map(([name, lines]) => (
                        <div key={name}>
                          <div className="font-mono-tech text-dim" style={{ fontSize: '10px', marginBottom: '2px' }}>
                            {name}
                          </div>
                          <pre
                            className="font-mono-tech text-muted"
                            style={{
                              margin: 0,
                              padding: '8px',
                              fontSize: '10px',
                              maxHeight: '140px',
                              overflow: 'auto',
                              background: 'var(--bg-subtle)',
                              border: '1px solid var(--border-subtle)',
                              borderRadius: 'var(--radius-panel)',
                            }}
                          >
                            {lines.join('\n')}
                          </pre>
                        </div>
                      ))}
                  </div>
                </details>
              )}
            </PanelFrame>
          )}
        </SurfaceCard>
      </div>
      <ConfirmModal
        open={pendingRestoreFile !== null}
        onClose={() => setPendingRestoreFile(null)}
        danger
        title="Restore From JSON File?"
        confirmLabel={restoringFile ? 'Restoring…' : 'Restore File'}
        description={
          <>
            This replaces your current workspace data with{' '}
            <strong>{pendingRestoreFile?.name}</strong>. The server keeps a safety backup before restoring.
          </>
        }
        onConfirm={() => {
          void confirmRestoreFile();
        }}
      />
      <ConfirmModal
        open={wipeConfirmOpen}
        onClose={() => setWipeConfirmOpen(false)}
        danger
        requireText="WIPE"
        title="Wipe Entire Workspace"
        confirmLabel="Wipe Workspace"
        description={
          <>
            This permanently deletes all subjects, timetable plans, revision logs, and saved lists
            from your local database (a safety backup is created on the server first).
          </>
        }
        onConfirm={async () => {
          setWipeConfirmOpen(false);
          await onWipeDemo();
          await onDataChanged();
        }}
      />
    </>
  );
};
