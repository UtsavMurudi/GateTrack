import React, { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AppMeta,
  AppSettings,
  BackupInfo,
  DiagnosticsReport,
  TickTickStatus,
  UpdateCheckStatus,
  UpdateJobStatus,
} from '@shared/types';
import { api } from '@/utils/api';
import { formatLocalDateTime, getLocalTodayIso, triggerTextDownload } from '@/utils/format';
import {
  SurfaceCard,
  RangeSlider,
  FieldInput,
  InfoTip,
  PanelFrame,
  StatusDot,
  ActionButton,
  ConfirmModal,
} from './ui';
import { GateGrindSyncCard } from './settings/GateGrindSyncCard';
import { PyqLibraryCard } from './settings/PyqLibraryCard';
import { BackupsDiagnosticsCard } from './settings/BackupsDiagnosticsCard';
import { TickTickTaskSyncPanel } from './settings/TickTickTaskSyncPanel';
import { Database, Download, ExternalLink, KeyRound, Play, RefreshCw } from 'lucide-react';

export interface SettingsViewProps {
  settings: AppSettings;
  meta: AppMeta;
  ticktickStatus: TickTickStatus;
  updateStatus: UpdateCheckStatus | null;
  updateJob: UpdateJobStatus;
  updatingTarget: string | null;
  checkingUpdates: boolean;
  onCheckForUpdates: () => Promise<void>;
  onApplyUpdate: () => Promise<void>;
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<boolean | void>;
  onRefresh: () => Promise<void>;
  onLoadDemo: () => Promise<void>;
  onWipeDemo: () => Promise<void>;
  onOpenOnboarding: () => void;
  onOpenWalkthroughs: () => void;
  onInspectQuestion?: (questionId: string) => void;
  onNotify: (message: string, tone?: 'olive' | 'amber' | 'cobalt' | 'red') => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  meta,
  ticktickStatus,
  updateStatus,
  updateJob,
  updatingTarget,
  checkingUpdates,
  onCheckForUpdates,
  onApplyUpdate,
  onUpdateSettings,
  onRefresh,
  onLoadDemo,
  onWipeDemo,
  onOpenOnboarding,
  onOpenWalkthroughs,
  onInspectQuestion,
  onNotify,
}) => {
  const [examDate, setExamDate] = useState(settings.examDate);
  const [timezoneOffset, setTimezoneOffset] = useState(settings.timezoneOffset);
  const [draftWeekdayCapMin, setDraftWeekdayCapMin] = useState(settings.weekdayCapacityMinutes);
  const [draftWeekendCapMin, setDraftWeekendCapMin] = useState(settings.weekendCapacityMinutes);
  const [draftDailyEffortMin, setDraftDailyEffortMin] = useState(settings.dailyEffortTargetMinutes);
  const [draftDesiredRetention, setDraftDesiredRetention] = useState(settings.srDesiredRetention ?? 0.9);
  const [draftWeights, setDraftWeights] = useState(settings.masteryWeights);
  const [ticktickToken, setTicktickToken] = useState('');
  const [backups, setBackups] = useState<BackupInfo[]>([]);
  const [diagnostics, setDiagnostics] = useState<DiagnosticsReport | null>(null);
  const [healthInfo, setHealthInfo] = useState<{
    version?: string;
    gitSha?: string | null;
    startedAt?: string;
    distServerMtime?: string | null;
  } | null>(null);
  const [syncRefreshToken, setSyncRefreshToken] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [statusWarning, setStatusWarning] = useState<string | null>(null);
  const [pendingRestoreFilename, setPendingRestoreFilename] = useState<string | null>(null);
  const restoreInFlightRef = useRef(false);
  const backupsLoadSeqRef = useRef(0);

  useEffect(() => {
    setExamDate(settings.examDate);
  }, [settings.examDate]);

  useEffect(() => {
    setTimezoneOffset(settings.timezoneOffset);
  }, [settings.timezoneOffset]);

  useEffect(() => {
    setDraftWeekdayCapMin(settings.weekdayCapacityMinutes);
  }, [settings.weekdayCapacityMinutes]);

  useEffect(() => {
    setDraftWeekendCapMin(settings.weekendCapacityMinutes);
  }, [settings.weekendCapacityMinutes]);

  useEffect(() => {
    setDraftDailyEffortMin(settings.dailyEffortTargetMinutes);
  }, [settings.dailyEffortTargetMinutes]);

  useEffect(() => {
    setDraftDesiredRetention(settings.srDesiredRetention ?? 0.9);
  }, [settings.srDesiredRetention]);

  useEffect(() => {
    setDraftWeights(settings.masteryWeights);
  }, [
    settings.masteryWeights.lectures,
    settings.masteryWeights.dpps,
    settings.masteryWeights.pyqs,
  ]);

  const loadBackups = useCallback(async () => {
    const seq = ++backupsLoadSeqRef.current;
    const [bRes, dRes, hRes] = await Promise.allSettled([
      api.get<{ backups: BackupInfo[] }>('/sync/backups'),
      api.get<DiagnosticsReport>('/settings/diagnostics'),
      api.get<{ version?: string; gitSha?: string | null; startedAt?: string; distServerMtime?: string | null }>('/health'),
    ]);
    if (seq !== backupsLoadSeqRef.current) return;
    const failed: string[] = [];
    if (bRes.status === 'fulfilled') setBackups(bRes.value.backups);
    else failed.push('backups');
    if (dRes.status === 'fulfilled') setDiagnostics(dRes.value);
    else failed.push('diagnostics');
    if (hRes.status === 'fulfilled') setHealthInfo(hRes.value);
    else failed.push('health');
    setStatusWarning(
      failed.length > 0 ? `Could not refresh ${failed.join(', ')} status right now.` : null,
    );
  }, []);

  useEffect(() => {
    void loadBackups();
  }, [loadBackups]);

  const handleSaveTarget = async () => {
    setBusy('target');
    try {
      const ok = await onUpdateSettings({ examDate, timezoneOffset });
      if (ok !== false) {
        onNotify('Exam date & timezone saved.', 'olive');
      }
    } finally {
      setBusy(null);
    }
  };

  const handleSaveToken = async (e: React.FormEvent) => {
    e.preventDefault();
    if (ticktickToken.trim().length < 8) {
      onNotify('Paste a valid TickTick Personal API Token (8+ chars).', 'amber');
      return;
    }
    setBusy('token');
    try {
      await api.post('/ticktick/token', { token: ticktickToken.trim() });
      setTicktickToken('');
      await onRefresh();
      onNotify('TickTick token saved securely to server/.env (never returned to UI).', 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save token.', 'red');
    } finally {
      setBusy(null);
    }
  };

  const handleBackup = async () => {
    setBusy('backup');
    try {
      await api.post('/sync/backup', { label: 'manual' });
      await loadBackups();
      onNotify('Created rolling backup in server/data/backups/.', 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to create backup.', 'red');
    } finally {
      setBusy(null);
    }
  };

  const handleDownloadJson = async () => {
    try {
      const json = await api.downloadText('/sync/export-json');
      triggerTextDownload(json, `gcc-backup-${getLocalTodayIso()}.json`, 'application/json');
      onNotify('Downloaded JSON workspace backup.', 'cobalt');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to download backup.', 'red');
    }
  };

  const requestRestoreServerBackup = async (filename: string) => {
    if (restoreInFlightRef.current) return;
    setPendingRestoreFilename(filename);
  };

  const handleRestoreServerBackup = async (filename: string) => {
    if (restoreInFlightRef.current) return;
    restoreInFlightRef.current = true;
    setPendingRestoreFilename(null);
    setRestoreBusy(true);
    try {
      await api.post('/sync/restore', { filename });
      await Promise.all([onRefresh(), loadBackups()]);
      setSyncRefreshToken((n) => n + 1);
      onNotify(`Restored snapshot ${filename}.`, 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to restore snapshot.', 'red');
    } finally {
      restoreInFlightRef.current = false;
      setRestoreBusy(false);
    }
  };

  const masteryWeights = draftWeights;
  const totalWeight = Math.round((masteryWeights.lectures + masteryWeights.dpps + masteryWeights.pyqs) * 10) / 10;

  return (
    <div className="flex-col gap-4">
      <div className="flex-between flex-wrap gap-2">
        <div className="flex-col" style={{ gap: '2px' }}>
          <span className="section-label-muted">WORKSPACE &amp; THEME</span>
          <h1 className="page-title-mono" style={{ margin: 0 }}>
            Settings
          </h1>
        </div>
        <span className={`badge ${meta.isDemo ? 'badge-amber' : 'badge-olive'}`}>
          <StatusDot color={meta.isDemo ? 'amber' : 'olive'} />
          {meta.isDemo ? 'Demo Workspace' : 'Live Workspace'}
        </span>
      </div>

      <section className="metal-card flex-col gap-3" data-tour="set-snapshot-card" style={{ padding: '18px 20px' }}>
        <div className="flex-col gap-1">
          <span className="font-mono-tech" style={{ fontSize: '11px', fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', opacity: 0.85 }}>
            System Snapshot · Backups · Guides
          </span>
          <div className="flex-row gap-4 flex-wrap font-mono-tech tabular-nums" style={{ fontSize: '12px' }}>
            <span>Exam: <strong>{examDate}</strong></span>
            <span>TZ: <strong>{timezoneOffset}</strong></span>
            <span>Backups: <strong>{backups.length}</strong></span>
            {healthInfo && (
              <span>
                Version:{' '}
                <strong>
                  v{healthInfo.version ?? '—'}
                  {healthInfo.gitSha ? ` (${healthInfo.gitSha})` : ''}
                </strong>
              </span>
            )}
          </div>
          {(updatingTarget || updateJob.state === 'error' || updateStatus) && (
            <div className="font-mono-tech" style={{ fontSize: '10.5px', opacity: 0.92 }}>
              {updatingTarget ? (
                <span>{updateJob.message ?? `Updating to v${updatingTarget}…`}</span>
              ) : updateJob.state === 'error' ? (
                <span className="text-red">{updateJob.error ?? updateJob.message ?? 'Last update failed.'}</span>
              ) : updateStatus ? (
                <span
                  className={
                    updateStatus.source === 'error'
                      ? 'text-amber'
                      : updateStatus.updateAvailable
                        ? 'text-cobalt'
                        : 'text-olive'
                  }
                >
                  {updateStatus.source === 'error'
                    ? updateStatus.error ?? 'Could not check GitHub Releases.'
                    : updateStatus.updateAvailable && updateStatus.latestVersion
                      ? `Update available: v${updateStatus.latestVersion} (checked ${formatLocalDateTime(updateStatus.checkedAt)})`
                      : `Up to date · checked ${formatLocalDateTime(updateStatus.checkedAt)}`}
                </span>
              ) : null}
            </div>
          )}
          {statusWarning && (
            <div className="font-mono-tech text-amber" style={{ fontSize: '10.5px' }}>
              {statusWarning}
            </div>
          )}
        </div>
        <div
          className="flex-row gap-2 flex-wrap"
          style={{
            alignItems: 'center',
            paddingTop: '12px',
            borderTop: '1px solid color-mix(in srgb, currentColor 16%, transparent)',
          }}
        >
          {updateStatus?.updateAvailable && updateStatus.autoUpdateSupported && (
            <ActionButton
              size="sm"
              variant="primary"
              disabled={Boolean(updatingTarget)}
              onClick={() => void onApplyUpdate()}
            >
              <Download size={12} aria-hidden="true" />
              <span>{updatingTarget ? 'Updating…' : `Update to v${updateStatus.latestVersion}`}</span>
            </ActionButton>
          )}
          {updateStatus?.updateAvailable && (
            <a
              className="btn-rect hit-expand"
              href={updateStatus.releaseUrl}
              target="_blank"
              rel="noopener noreferrer"
              style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
            >
              <span>Release Notes</span>
              <ExternalLink size={11} aria-hidden="true" />
            </a>
          )}
          <button
            type="button"
            className="btn-rect hit-expand"
            onClick={() => void handleBackup()}
            disabled={busy === 'backup'}
          >
            <Database size={11} style={{ marginRight: '5px', verticalAlign: '-2px' }} />
            Backup Now
          </button>
          <button
            type="button"
            className="btn-rect hit-expand"
            onClick={() => void handleDownloadJson()}
          >
            <Download size={11} style={{ marginRight: '5px', verticalAlign: '-2px' }} />
            Export JSON
          </button>
          <button
            type="button"
            className="btn-rect hit-expand"
            disabled={checkingUpdates || Boolean(updatingTarget)}
            onClick={() => void onCheckForUpdates()}
          >
            <RefreshCw size={11} style={{ marginRight: '5px', verticalAlign: '-2px' }} />
            {checkingUpdates ? 'Checking…' : 'Check for Updates'}
          </button>
          <button
            type="button"
            className="btn-rect hit-expand"
            onClick={onOpenOnboarding}
          >
            <Play size={11} style={{ marginRight: '5px', verticalAlign: '-2px' }} />
            Setup Wizard
          </button>
          <button
            type="button"
            className="btn-rect hit-expand"
            onClick={onOpenWalkthroughs}
          >
            Walkthroughs
          </button>
        </div>
      </section>

      <div className="bento-grid">
        {/* Exam Target & Capacity */}
        <div className="col-span-6" data-tour="set-target-card" style={{ display: 'flex', flexDirection: 'column' }}>
          <SurfaceCard
            className="flex-1"
            code="Settings"
            title="Exam Target & Capacity"
            status="cobalt"
          >
            <div className="grid-2">
              <FieldInput
                label="GATE Exam Date"
                type="date"
                value={examDate}
                onChange={(e) => setExamDate(e.target.value)}
                hint="Default: 2028-02-05"
              />
              <FieldInput
                label="Local Timezone Offset"
                value={timezoneOffset}
                onChange={(e) => setTimezoneOffset(e.target.value)}
                placeholder="+0530"
                hint="Used by TickTick Open API query"
              />
            </div>
            <div className="flex-between flex-wrap gap-2">
              <ActionButton
                size="sm"
                variant="primary"
                disabled={busy === 'target'}
                onClick={() => void handleSaveTarget()}
              >
                Save Exam Date &amp; Offset
              </ActionButton>
            </div>

            <hr className="ui-divider" />

            <div className="grid-2" style={{ gap: '20px' }}>
              <RangeSlider
                min={1}
                max={12}
                step={0.5}
                value={+(draftWeekdayCapMin / 60).toFixed(1)}
                onChange={(v) => setDraftWeekdayCapMin(Math.round(v * 60))}
                onCommit={(v) => {
                  void onUpdateSettings({ weekdayCapacityMinutes: Math.round(v * 60) }).then((ok) => {
                    if (ok === false) setDraftWeekdayCapMin(settings.weekdayCapacityMinutes);
                  });
                }}
                label="Weekday Capacity"
                valueDisplay={`${(draftWeekdayCapMin / 60).toFixed(1)}h`}
                accentColor="cobalt"
              />
              <RangeSlider
                min={1}
                max={14}
                step={0.5}
                value={+(draftWeekendCapMin / 60).toFixed(1)}
                onChange={(v) => setDraftWeekendCapMin(Math.round(v * 60))}
                onCommit={(v) => {
                  void onUpdateSettings({ weekendCapacityMinutes: Math.round(v * 60) }).then((ok) => {
                    if (ok === false) setDraftWeekendCapMin(settings.weekendCapacityMinutes);
                  });
                }}
                label="Weekend Capacity"
                valueDisplay={`${(draftWeekendCapMin / 60).toFixed(1)}h`}
                accentColor="amber"
              />
            </div>
            <RangeSlider
              min={1}
              max={12}
              step={0.5}
              value={+(draftDailyEffortMin / 60).toFixed(1)}
              onChange={(v) => setDraftDailyEffortMin(Math.round(v * 60))}
              onCommit={(v) => {
                const minutes = Math.round(v * 60);
                void onUpdateSettings({
                  dailyEffortTargetMinutes: minutes,
                  weeklyEffortTargetMinutes: minutes * 7,
                }).then((ok) => {
                  if (ok === false) setDraftDailyEffortMin(settings.dailyEffortTargetMinutes);
                });
              }}
              label="Daily Effort Quota (Effort Telemetry)"
              valueDisplay={`${(draftDailyEffortMin / 60).toFixed(1)}h (${draftDailyEffortMin}m)`}
              footerLeft="Effort Telemetry & dashboard ring"
              footerRight="Separate from timetable"
              accentColor="cobalt"
            />
            <RangeSlider
              min={0.85}
              max={0.94}
              step={0.01}
              value={draftDesiredRetention}
              onChange={(v) => setDraftDesiredRetention(+v.toFixed(2))}
              onCommit={(v) => {
                void onUpdateSettings({ srDesiredRetention: +v.toFixed(2) }).then((ok) => {
                  if (ok === false) setDraftDesiredRetention(settings.srDesiredRetention ?? 0.9);
                });
              }}
              label="FSRS-6 Desired Retention"
              labelEnd={
                <InfoTip
                  label="About FSRS-6 Desired Retention"
                  align="start"
                  placement="above"
                  text="Target recall probability when a chapter becomes due. Higher values (e.g. 94%) schedule shorter, more frequent intervals for exam sprints; lower values (e.g. 85%) space reviews further apart."
                />
              }
              valueDisplay={`${Math.round(draftDesiredRetention * 100)}%`}
              footerLeft="0.85 = fewer reviews · 0.90 sweet spot"
              footerRight="0.94 = dense exam sprint"
              accentColor="olive"
            />
          </SurfaceCard>
        </div>

        {/* Mastery Weights (40/20/40) & TickTick Token */}
        <div className="col-span-6" data-tour="set-weights-card" style={{ display: 'flex', flexDirection: 'column' }}>
          <SurfaceCard
            className="flex-1"
            code="WEIGHTS & SECRETS"
            title="Mastery Weights & TickTick API"
            status={ticktickStatus.configured ? 'olive' : 'amber'}
          >
            <div className="flex-between">
              <span className="section-label-muted" style={{ fontSize: '10px' }}>
                SUBJECT MASTERY FORMULA (AUTO-NORMALIZES ZERO BUCKETS)
              </span>
              <span className="badge badge-neutral">Sum: {totalWeight}%</span>
            </div>

            <div className="flex-col gap-2">
              <RangeSlider
                min={0}
                max={100}
                step={5}
                value={masteryWeights.lectures}
                onChange={(v) => setDraftWeights((prev) => ({ ...prev, lectures: v }))}
                onCommit={(v) => {
                  void onUpdateSettings({
                    masteryWeights: { ...draftWeights, lectures: v },
                  }).then((ok) => {
                    if (ok === false) setDraftWeights(settings.masteryWeights);
                  });
                }}
                label="Lectures Weight"
                valueDisplay={`${masteryWeights.lectures}%`}
                accentColor="cobalt"
              />
              <RangeSlider
                min={0}
                max={100}
                step={5}
                value={masteryWeights.dpps}
                onChange={(v) => setDraftWeights((prev) => ({ ...prev, dpps: v }))}
                onCommit={(v) => {
                  void onUpdateSettings({
                    masteryWeights: { ...draftWeights, dpps: v },
                  }).then((ok) => {
                    if (ok === false) setDraftWeights(settings.masteryWeights);
                  });
                }}
                label="Subject DPPs Weight"
                valueDisplay={`${masteryWeights.dpps}%`}
                accentColor="amber"
              />
              <RangeSlider
                min={0}
                max={100}
                step={5}
                value={masteryWeights.pyqs}
                onChange={(v) => setDraftWeights((prev) => ({ ...prev, pyqs: v }))}
                onCommit={(v) => {
                  void onUpdateSettings({
                    masteryWeights: { ...draftWeights, pyqs: v },
                  }).then((ok) => {
                    if (ok === false) setDraftWeights(settings.masteryWeights);
                  });
                }}
                label="PYQs Weight"
                valueDisplay={`${masteryWeights.pyqs}%`}
                accentColor="olive"
              />
            </div>

            <hr className="ui-divider" />

            <PanelFrame padding="sm" className="flex-col gap-2">
              <div className="flex-between">
                <div className="flex-row gap-2">
                  <KeyRound size={13} className="text-amber" />
                  <strong style={{ fontSize: '12px' }}>TickTick Personal API Token</strong>
                </div>
                <span className={`badge ${ticktickStatus.configured ? 'badge-olive' : 'badge-amber'}`}>
                  <StatusDot color={ticktickStatus.configured ? 'olive' : 'amber'} />
                  {ticktickStatus.configured ? 'Configured in .env' : 'Not Configured'}
                </span>
              </div>
              <form onSubmit={(e) => void handleSaveToken(e)} className="flex-row gap-2">
                <div className="flex-1">
                  <FieldInput
                    type="password"
                    placeholder="Paste TickTick Personal API token..."
                    value={ticktickToken}
                    onChange={(e) => setTicktickToken(e.target.value)}
                  />
                </div>
                <ActionButton
                  type="submit"
                  size="sm"
                  variant="primary"
                  disabled={busy === 'token' || !ticktickToken.trim()}
                >
                  Save to .env
                </ActionButton>
              </form>
              <span className="font-mono-tech text-dim" style={{ fontSize: '11px' }}>
                {meta.isDemo
                  ? 'Demo mode stores this mock value in browser localStorage only.'
                  : `Stored exclusively in ${ticktickStatus.envPath}. Never echoed back to the browser.`}
              </span>
              <TickTickTaskSyncPanel
                settings={settings}
                ticktickStatus={ticktickStatus}
                onUpdateSettings={onUpdateSettings}
                onRefresh={onRefresh}
                onNotify={onNotify}
              />
            </PanelFrame>
          </SurfaceCard>
        </div>
      </div>

      <PyqLibraryCard
        settings={settings}
        onUpdateSettings={onUpdateSettings}
        onRefresh={onRefresh}
        onInspectQuestion={onInspectQuestion}
        onNotify={onNotify}
      />

      <details className="onboarding-disclosure">
        <summary className="font-mono-tech" style={{ fontSize: '12px', fontWeight: 700, cursor: 'pointer' }}>
          Legacy: GATE Grind Direct Sync (Deprecated)
        </summary>
        <div style={{ marginTop: '10px' }}>
          <GateGrindSyncCard
            refreshToken={syncRefreshToken}
            restoreBusy={restoreBusy}
            onRefresh={onRefresh}
            onDataChanged={loadBackups}
            onRestoreBackup={requestRestoreServerBackup}
            onNotify={onNotify}
          />
        </div>
      </details>

      <BackupsDiagnosticsCard
        meta={meta}
        backups={backups}
        diagnostics={diagnostics}
        healthInfo={healthInfo}
        updateStatus={updateStatus}
        backupBusy={busy === 'backup'}
        restoreBusy={restoreBusy}
        onCreateBackup={handleBackup}
        onDownloadJson={handleDownloadJson}
        onRestoreServerBackup={requestRestoreServerBackup}
        onDataChanged={loadBackups}
        onRefresh={onRefresh}
        onLoadDemo={onLoadDemo}
        onWipeDemo={onWipeDemo}
        onNotify={onNotify}
      />
      <ConfirmModal
        open={pendingRestoreFilename !== null}
        onClose={() => setPendingRestoreFilename(null)}
        danger
        title="Restore Server Snapshot?"
        confirmLabel={restoreBusy ? 'Restoring…' : 'Restore Snapshot'}
        description={
          <>
            This replaces your current workspace data with{' '}
            <strong>{pendingRestoreFilename}</strong>. The server keeps a safety backup before restoring.
          </>
        }
        onConfirm={() => {
          if (pendingRestoreFilename) {
            void handleRestoreServerBackup(pendingRestoreFilename);
          }
        }}
      />
    </div>
  );
};
