import React, { useRef, useState } from 'react';
import type {
  AppMeta,
  AppSettings,
  AutoIndexRunSummary,
  BackupInfo,
  BackupVerificationResult,
  DiagnosticsReport,
  GateGrindDirectStatus,
  RecallStatusResponse,
  TickTickStatus,
  UpdateCheckStatus,
  UpdateJobStatus,
} from '@shared/types';
import { api } from '@/utils/api';
import { formatLocalDateTime, getLocalTodayIso, triggerTextDownload } from '@/utils/format';
import { formatGateGrindSyncMessage, pullGateGrind } from '@/utils/gategrind';
import {
  ConfirmModal,
  SurfaceCard,
  RangeSlider,
  FieldInput,
  FieldSelect,
  InfoTip,
  PanelFrame,
  StatusDot,
  ActionButton,
} from './ui';
import { Database, Download, ExternalLink, KeyRound, Play, RefreshCw, Sparkles, Trash2, Upload } from 'lucide-react';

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
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  onRefresh: () => Promise<void>;
  onLoadDemo: () => Promise<void>;
  onWipeDemo: () => Promise<void>;
  onOpenOnboarding: () => void;
  onOpenWalkthroughs: () => void;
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
  const [gateGrindKey, setGateGrindKey] = useState('');
  const [ggStatus, setGgStatus] = useState<GateGrindDirectStatus | null>(null);
  const [geminiKey, setGeminiKey] = useState('');
  const [recallStatus, setRecallStatus] = useState<RecallStatusResponse | null>(null);
  const [draftResourcesDir, setDraftResourcesDir] = useState('');
  const [draftResourcesInclude, setDraftResourcesInclude] = useState('');
  const [backups, setBackups] = useState<BackupInfo[]>([]);
  const [diagnostics, setDiagnostics] = useState<DiagnosticsReport | null>(null);
  const [healthInfo, setHealthInfo] = useState<{
    version?: string;
    gitSha?: string | null;
    startedAt?: string;
    distServerMtime?: string | null;
  } | null>(null);
  const [verifyResult, setVerifyResult] = useState<BackupVerificationResult | null>(null);
  const [canary, setCanary] = useState<{ healthy: boolean; checks: Array<{ name: string; ok: boolean; detail: string }>; driftWarnings: string[] } | null>(null);
  const [syncAudit, setSyncAudit] = useState<Array<{ id: string; at: string; source: string; added: number; updated: number; kept: number; snapshotBackupFilename?: string }>>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [wipeConfirmOpen, setWipeConfirmOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    setExamDate(settings.examDate);
    setTimezoneOffset(settings.timezoneOffset);
    setDraftWeekdayCapMin(settings.weekdayCapacityMinutes);
    setDraftWeekendCapMin(settings.weekendCapacityMinutes);
    setDraftDailyEffortMin(settings.dailyEffortTargetMinutes);
    setDraftDesiredRetention(settings.srDesiredRetention ?? 0.9);
    setDraftWeights(settings.masteryWeights);
  }, [
    settings.examDate,
    settings.timezoneOffset,
    settings.weekdayCapacityMinutes,
    settings.weekendCapacityMinutes,
    settings.dailyEffortTargetMinutes,
    settings.srDesiredRetention,
    settings.masteryWeights,
  ]);

  const loadBackups = async () => {
    try {
      const [bRes, dRes, cRes, aRes, ggRes, hRes, recRes] = await Promise.all([
        api.get<{ backups: BackupInfo[] }>('/sync/backups'),
        api.get<DiagnosticsReport>('/settings/diagnostics'),
        api.get<{ healthy: boolean; checks: Array<{ name: string; ok: boolean; detail: string }>; driftWarnings: string[] }>('/sync/gategrind/canary'),
        api.get<{ entries: Array<{ id: string; at: string; source: string; added: number; updated: number; kept: number; snapshotBackupFilename?: string }> }>('/sync/audit'),
        api.get<GateGrindDirectStatus>('/sync/gategrind/status'),
        api.get<{ version?: string; gitSha?: string | null; startedAt?: string; distServerMtime?: string | null }>('/health'),
        api.get<RecallStatusResponse>('/highlights/recall/status'),
      ]);
      setBackups(bRes.backups);
      setDiagnostics(dRes);
      setCanary(cRes);
      setSyncAudit(aRes.entries ?? []);
      setGgStatus(ggRes);
      setHealthInfo(hRes);
      setRecallStatus(recRes);
      setDraftResourcesDir(recRes.resourcesDirDisplay ?? '');
      setDraftResourcesInclude((recRes.resourcesInclude ?? []).join('; '));
      if (dRes.latestBackup) setVerifyResult(dRes.latestBackup);
    } catch {
      // Ignore offline backup listing errors
    }
  };

  const handleVerifyBackup = async (filename?: string) => {
    setBusy('verify');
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
      setBusy(null);
    }
  };

  React.useEffect(() => {
    void loadBackups();
  }, []);

  const handleSaveTarget = async () => {
    setBusy('target');
    try {
      await onUpdateSettings({ examDate, timezoneOffset });
      onNotify('Exam date & timezone saved.', 'olive');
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

  const handleSaveGateGrindKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (gateGrindKey.trim().length < 8) {
      onNotify('Paste a valid GATE Grind access key (pyq_...).', 'amber');
      return;
    }
    setBusy('gg-key');
    try {
      const res = await api.post<{ ok: boolean; status: GateGrindDirectStatus }>(
        '/sync/gategrind/key',
        { key: gateGrindKey.trim() },
      );
      setGateGrindKey('');
      setGgStatus(res.status);
      onNotify('GATE Grind access key saved to server/.env (never returned to UI).', 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save access key.', 'red');
    } finally {
      setBusy(null);
    }
  };

  const handleRemoveGateGrindKey = async () => {
    setBusy('gg-remove');
    try {
      const res = await api.delete<{ ok: boolean; status: GateGrindDirectStatus }>(
        '/sync/gategrind/key',
      );
      setGgStatus(res.status);
      onNotify('Removed GATE Grind access key from server/.env.', 'cobalt');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to remove access key.', 'red');
    } finally {
      setBusy(null);
    }
  };

  const handlePullGateGrind = async () => {
    setBusy('gg-pull');
    try {
      const res = await pullGateGrind();
      setGgStatus(res.status);
      await Promise.all([onRefresh(), loadBackups()]);
      onNotify(formatGateGrindSyncMessage(res.counts, res.warnings), 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'GATE Grind sync failed.', 'red');
    } finally {
      setBusy(null);
    }
  };

  const handleSaveGeminiKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (geminiKey.trim().length < 8) {
      onNotify('Paste a valid Gemini API key (8+ chars).', 'amber');
      return;
    }
    setBusy('gemini-key');
    try {
      const res = await api.post<{ ok: boolean; status: RecallStatusResponse }>(
        '/highlights/recall/key',
        { key: geminiKey.trim() },
      );
      setGeminiKey('');
      setRecallStatus(res.status);
      onNotify('Gemini API key saved securely to server/.env (never returned to UI).', 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save Gemini API key.', 'red');
    } finally {
      setBusy(null);
    }
  };

  const handleRemoveGeminiKey = async () => {
    setBusy('gemini-remove');
    try {
      const res = await api.delete<{ ok: boolean; status: RecallStatusResponse }>(
        '/highlights/recall/key',
      );
      setRecallStatus(res.status);
      onNotify('Removed Gemini API key from server/.env.', 'cobalt');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to remove Gemini API key.', 'red');
    } finally {
      setBusy(null);
    }
  };

  const handleSaveRecallConfig = async (patch: {
    model?: string;
    resourcesDir?: string;
    resourcesInclude?: string;
    webGroundingEnabled?: boolean;
    autoGenerateEnabled?: boolean;
    autoIndexOnStartupEnabled?: boolean;
  }) => {
    setBusy('recall-config');
    try {
      const res = await api.post<{ ok: boolean; status: RecallStatusResponse }>(
        '/highlights/recall/config',
        patch,
      );
      setRecallStatus(res.status);
      setDraftResourcesDir(res.status.resourcesDirDisplay ?? '');
      setDraftResourcesInclude((res.status.resourcesInclude ?? []).join('; '));
      onNotify('Recall AI configuration saved to server/.env.', 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save Recall AI config.', 'red');
    } finally {
      setBusy(null);
    }
  };

  const handleScanRecallResources = async (dryRun: boolean) => {
    setBusy(dryRun ? 'recall-dry-run' : 'recall-index');
    try {
      if (dryRun) {
        const res = await api.post<{
          ok: boolean;
          dryRun: boolean;
          run: AutoIndexRunSummary;
          candidateCount: number;
          skippedCount: number;
          estimatedStoreMB: number;
          status: RecallStatusResponse;
        }>('/highlights/recall/resources/scan', { dryRun: true }, { timeoutMs: 60_000 });
        setRecallStatus(res.status);
        onNotify(res.run.message, res.run.status === 'noop' ? 'olive' : 'amber');
        return;
      }

      const started = await api.post<{
        ok: boolean;
        started: boolean;
        status: RecallStatusResponse;
      }>('/highlights/recall/resources/scan', { dryRun: false, async: true }, { timeoutMs: 30_000 });
      setRecallStatus({ ...started.status, isIndexing: true });
      onNotify('Started background Scan & Index — watch progress below.', 'cobalt');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'GATE Resources scan failed.', 'red');
    } finally {
      setBusy(null);
    }
  };

  // Poll Recall AI indexing status while a background scan is active
  React.useEffect(() => {
    if (!recallStatus?.isIndexing) return;
    let active = true;
    const timer = window.setInterval(() => {
      void api
        .get<RecallStatusResponse>('/highlights/recall/status')
        .then((next) => {
          if (!active) return;
          setRecallStatus(next);
          if (!next.isIndexing && next.lastAutoIndexRun) {
            const run = next.lastAutoIndexRun;
            const tone =
              run.status === 'ok' || run.status === 'noop'
                ? 'olive'
                : run.status === 'partial' || run.status === 'budget_exceeded'
                  ? 'amber'
                  : run.status === 'offline'
                    ? 'cobalt'
                    : 'red';
            onNotify(run.message, tone);
          }
        })
        .catch(() => {
          // Ignore transient poll error; next tick retries
        });
    }, 2000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [recallStatus?.isIndexing, onNotify]);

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

  const handleRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const data = JSON.parse(text) as Record<string, unknown>;
      await api.post('/sync/restore', { data });
      await onRefresh();
      onNotify(`Restored workspace from ${file.name}.`, 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Invalid backup JSON file.', 'red');
    } finally {
      e.target.value = '';
    }
  };

  const handleRestoreServerBackup = async (filename: string) => {
    try {
      await api.post('/sync/restore', { filename });
      await onRefresh();
      onNotify(`Restored snapshot ${filename}.`, 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to restore snapshot.', 'red');
    }
  };

  const masteryWeights = draftWeights;
  const totalWeight = Math.round((masteryWeights.lectures + masteryWeights.dpps + masteryWeights.pyqs) * 10) / 10;

  return (
    <div className="flex-col gap-4">
      <div className="flex-between flex-wrap gap-2">
        <div className="flex-col" style={{ gap: '2px' }}>
          <span className="section-label-muted">WORKSPACE &amp; THEME</span>
          <h2 className="page-title-mono" style={{ margin: 0 }}>
            Settings
          </h2>
        </div>
        <span className={`badge ${meta.isDemo ? 'badge-amber' : 'badge-olive'}`}>
          <StatusDot color={meta.isDemo ? 'amber' : 'olive'} />
          {meta.isDemo ? 'Demo Workspace' : 'Live Workspace'}
        </span>
      </div>

      <section className="metal-card flex-between flex-wrap gap-4" data-tour="set-snapshot-card" style={{ padding: '20px' }}>
        <div className="flex-col gap-2" style={{ minWidth: '220px' }}>
          <span className="font-mono-tech" style={{ fontSize: '11px', fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', opacity: 0.85 }}>
            System Snapshot · Backup · Theme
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
        </div>
        <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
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

          <div className="grid-2">
            <RangeSlider
              min={2}
              max={10}
              step={0.5}
              value={+(draftWeekdayCapMin / 60).toFixed(1)}
              onChange={(v) => setDraftWeekdayCapMin(Math.round(v * 60))}
              onCommit={(v) => void onUpdateSettings({ weekdayCapacityMinutes: Math.round(v * 60) })}
              label="Weekday Capacity"
              valueDisplay={`${(draftWeekdayCapMin / 60).toFixed(1)}h`}
              accentColor="cobalt"
            />
            <RangeSlider
              min={2}
              max={12}
              step={0.5}
              value={+(draftWeekendCapMin / 60).toFixed(1)}
              onChange={(v) => setDraftWeekendCapMin(Math.round(v * 60))}
              onCommit={(v) => void onUpdateSettings({ weekendCapacityMinutes: Math.round(v * 60) })}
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
              });
            }}
            label="Daily Effort Quota (Effort Telemetry)"
            valueDisplay={`${(draftDailyEffortMin / 60).toFixed(1)}h (${draftDailyEffortMin}m)`}
            footerLeft="Used by the Effort Telemetry ring & dashboard quota"
            footerRight="Independent of timetable capacity"
            accentColor="cobalt"
          />
          <RangeSlider
            min={0.85}
            max={0.94}
            step={0.01}
            value={draftDesiredRetention}
            onChange={(v) => setDraftDesiredRetention(+v.toFixed(2))}
            onCommit={(v) => void onUpdateSettings({ srDesiredRetention: +v.toFixed(2) })}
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
              onCommit={(v) =>
                void onUpdateSettings({
                  masteryWeights: { ...draftWeights, lectures: v },
                })
              }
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
              onCommit={(v) =>
                void onUpdateSettings({
                  masteryWeights: { ...draftWeights, dpps: v },
                })
              }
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
              onCommit={(v) =>
                void onUpdateSettings({
                  masteryWeights: { ...draftWeights, pyqs: v },
                })
              }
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
            <span className="font-mono-tech text-dim" style={{ fontSize: '10px' }}>
              Stored exclusively in {ticktickStatus.envPath}. Never echoed back to the browser.
            </span>
          </PanelFrame>
        </SurfaceCard>
        </div>
      </div>

      {/* Recall AI (Gemini & GATE Resources) */}
      <SurfaceCard
        code="RECALL AI // GEMINI"
        title="Recall AI (Gemini & GATE Resources)"
        status={recallStatus?.keyConfigured ? 'olive' : 'amber'}
      >
        <div className="bento-grid">
          <div className="col-span-6" style={{ display: 'flex', flexDirection: 'column' }}>
            <PanelFrame padding="sm" className="flex-col gap-2 flex-1">
              <div className="flex-between flex-wrap gap-2">
                <div className="flex-row gap-2" style={{ alignItems: 'center' }}>
                  <Sparkles size={13} className="text-cobalt" />
                  <strong style={{ fontSize: '12px' }}>Gemini API Key &amp; Model</strong>
                </div>
                <span className={`badge ${recallStatus?.keyConfigured ? 'badge-olive' : 'badge-amber'}`}>
                  <StatusDot color={recallStatus?.keyConfigured ? 'olive' : 'amber'} />
                  {recallStatus?.keyConfigured ? 'Configured in .env' : 'Not Configured'}
                </span>
              </div>

              <form onSubmit={(e) => void handleSaveGeminiKey(e)} className="flex-row gap-2 flex-wrap">
                <div className="flex-1" style={{ minWidth: '180px' }}>
                  <FieldInput
                    type="password"
                    placeholder="Paste GEMINI_API_KEY..."
                    value={geminiKey}
                    onChange={(e) => setGeminiKey(e.target.value)}
                  />
                </div>
                <ActionButton
                  type="submit"
                  size="sm"
                  variant="primary"
                  disabled={busy === 'gemini-key' || !geminiKey.trim()}
                >
                  Save to .env
                </ActionButton>
                {recallStatus?.keyConfigured && (
                  <ActionButton
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={busy === 'gemini-remove'}
                    onClick={() => void handleRemoveGeminiKey()}
                  >
                    Remove
                  </ActionButton>
                )}
              </form>

              <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'flex-end' }}>
                <div style={{ minWidth: '220px', flex: '1 1 220px' }}>
                  <FieldSelect
                    label="Gemini Model"
                    value={recallStatus?.model ?? 'gemini-3.5-flash-lite'}
                    disabled={busy === 'recall-config'}
                    onChange={(e) => void handleSaveRecallConfig({ model: e.target.value })}
                    options={[
                      { value: 'gemini-3.5-flash-lite', label: 'gemini-3.5-flash-lite (default)' },
                      { value: 'gemini-4-hydrogen', label: 'gemini-4-hydrogen' },
                      { value: 'gemini-3.8-flash', label: 'gemini-3.8-flash' },
                    ]}
                  />
                </div>
                <span className="font-mono-tech text-dim" style={{ fontSize: '10px', paddingBottom: '8px' }}>
                  Auto today: {recallStatus?.autoGenUsedToday ?? 0}/{recallStatus?.autoGenDailyCap ?? 3}
                </span>
              </div>

              <div className="flex-col gap-1" style={{ fontSize: '11px' }}>
                <label className="flex-row gap-2" style={{ alignItems: 'center', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={recallStatus?.autoGenerateEnabled ?? true}
                    disabled={busy === 'recall-config'}
                    onChange={(e) => void handleSaveRecallConfig({ autoGenerateEnabled: e.target.checked })}
                  />
                  <span>Auto-generate visible chapter (max 3/day)</span>
                </label>
                <label className="flex-row gap-2" style={{ alignItems: 'center', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={recallStatus?.autoIndexOnStartupEnabled ?? true}
                    disabled={busy === 'recall-config'}
                    onChange={(e) => void handleSaveRecallConfig({ autoIndexOnStartupEnabled: e.target.checked })}
                  />
                  <span>Auto-index PW resources on startup</span>
                </label>
                <label className="flex-row gap-2" style={{ alignItems: 'center', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={recallStatus?.webGroundingEnabled ?? false}
                    disabled={busy === 'recall-config'}
                    onChange={(e) => void handleSaveRecallConfig({ webGroundingEnabled: e.target.checked })}
                  />
                  <span>Web Grounding (Pass 2 · Paid Tier)</span>
                </label>
              </div>
            </PanelFrame>
          </div>

          <div className="col-span-6" style={{ display: 'flex', flexDirection: 'column' }}>
            <PanelFrame padding="sm" className="flex-col gap-2 flex-1">
              <strong style={{ fontSize: '12px' }}>Read-Only GATE Resources Index</strong>

              <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'flex-end' }}>
                <div className="flex-1" style={{ minWidth: '180px' }}>
                  <FieldInput
                    label="GATE_RESOURCES_DIR (Read-only)"
                    placeholder="e.g. E:\GATE Utsav"
                    value={draftResourcesDir}
                    onChange={(e) => setDraftResourcesDir(e.target.value)}
                  />
                </div>
                <ActionButton
                  size="sm"
                  disabled={busy === 'recall-config'}
                  onClick={() =>
                    void handleSaveRecallConfig({
                      resourcesDir: draftResourcesDir,
                      resourcesInclude: draftResourcesInclude,
                    })
                  }
                >
                  Save Paths
                </ActionButton>
              </div>

              <FieldInput
                label="Allowlist (semicolon-separated)"
                placeholder="PYQs; PW resources; Books/GATE Overflow for GATE CSE pyqs.pdf; Syllabus"
                value={draftResourcesInclude}
                onChange={(e) => setDraftResourcesInclude(e.target.value)}
              />

              <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
                <ActionButton
                  size="sm"
                  disabled={busy === 'recall-dry-run' || busy === 'recall-index' || Boolean(recallStatus?.isIndexing)}
                  onClick={() => void handleScanRecallResources(true)}
                >
                  {busy === 'recall-dry-run' ? 'Scanning…' : 'Dry-Run Scan'}
                </ActionButton>
                <ActionButton
                  size="sm"
                  variant="primary"
                  disabled={busy === 'recall-dry-run' || busy === 'recall-index' || Boolean(recallStatus?.isIndexing) || !recallStatus?.keyConfigured}
                  onClick={() => void handleScanRecallResources(false)}
                >
                  <RefreshCw size={12} />
                  {recallStatus?.isIndexing
                    ? recallStatus.indexingProgress
                      ? `Indexing ${recallStatus.indexingProgress.done}/${recallStatus.indexingProgress.total}…`
                      : 'Indexing…'
                    : busy === 'recall-index'
                      ? 'Starting…'
                      : 'Scan & Index'}
                </ActionButton>
              </div>

              <div className="flex-col" style={{ gap: '2px' }}>
                <span className="font-mono-tech text-dim tabular-nums" style={{ fontSize: '10px' }}>
                  {recallStatus?.indexedFileCount ?? 0} indexed · {recallStatus?.skippedFileCount ?? 0} skipped · {recallStatus?.estimatedStoreMB ?? 0} / {recallStatus?.budgetCapMB ?? 950} MB est. · Read-only · PYQs cloud-pinned
                </span>
                {recallStatus?.isIndexing && recallStatus.indexingProgress?.currentFile && (
                  <span className="font-mono-tech text-cobalt" style={{ fontSize: '10px' }}>
                    Uploading {recallStatus.indexingProgress.done + 1}/{recallStatus.indexingProgress.total}: {recallStatus.indexingProgress.currentFile}
                  </span>
                )}
                {recallStatus?.lastAutoIndexRun && !recallStatus.isIndexing && (
                  <span className="font-mono-tech text-dim" style={{ fontSize: '10px' }}>
                    Last {recallStatus.lastAutoIndexRun.trigger} run ({recallStatus.lastAutoIndexRun.status.toUpperCase()}): {recallStatus.lastAutoIndexRun.message}
                  </span>
                )}
                {recallStatus?.skippedFiles && recallStatus.skippedFiles.length > 0 && (
                  <details className="font-mono-tech text-dim" style={{ fontSize: '10px', marginTop: '3px' }}>
                    <summary style={{ cursor: 'pointer', userSelect: 'none' }}>
                      Show {recallStatus.skippedFiles.length} skipped/errored file(s)
                    </summary>
                    <ul style={{ margin: '4px 0 0', paddingLeft: '16px', display: 'flex', flexDirection: 'column', gap: '2px' }}>
                      {recallStatus.skippedFiles.map((f, idx) => (
                        <li key={`${f.relativePath}:${idx}`} style={{ wordBreak: 'break-word' }}>
                          <span className={f.status === 'error' ? 'text-red' : 'text-amber'}>
                            [{f.status}]
                          </span>{' '}
                          {f.relativePath}
                          {f.reason ? ` — ${f.reason}` : ''}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
            </PanelFrame>
          </div>
        </div>
        <span className="font-mono-tech text-dim" style={{ fontSize: '10px' }}>
          Stored exclusively in {recallStatus?.envPath ?? 'server/.env'}. Never echoed back or written into GATE_RESOURCES_DIR.
        </span>
      </SurfaceCard>

      {/* GATE Grind Direct Sync */}
      <div data-tour="set-gg-sync-card">
      <SurfaceCard
        code="THE GATE GRIND // SYNC"
        title="Direct Sync"
        status={ggStatus?.configured ? 'olive' : 'cobalt'}
      >
        <PanelFrame padding="sm" className="flex-col gap-2">
          <div className="flex-between flex-wrap gap-2">
            <div className="flex-row gap-2" style={{ alignItems: 'center' }}>
              <KeyRound size={13} className="text-cobalt" />
              <strong style={{ fontSize: '12px' }}>GATE Grind Access Key (Direct Sync)</strong>
            </div>
            <div className="flex-row gap-2" style={{ alignItems: 'center' }}>
              <span className={`badge ${ggStatus?.configured ? 'badge-olive' : 'badge-amber'}`}>
                <StatusDot color={ggStatus?.configured ? 'olive' : 'amber'} />
                {ggStatus?.configured ? 'Configured in .env' : 'Not Configured'}
              </span>
              {ggStatus?.configured && (
                <ActionButton
                  size="sm"
                  variant="primary"
                  status="olive"
                  disabled={busy === 'gg-pull'}
                  onClick={() => void handlePullGateGrind()}
                >
                  <RefreshCw size={12} />
                  {busy === 'gg-pull' ? 'Syncing...' : 'Sync Now'}
                </ActionButton>
              )}
            </div>
          </div>
          <form onSubmit={(e) => void handleSaveGateGrindKey(e)} className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
            <div className="flex-1" style={{ minWidth: '220px' }}>
              <FieldInput
                type="password"
                placeholder="Paste your GATE Grind access key (pyq_...)..."
                value={gateGrindKey}
                onChange={(e) => setGateGrindKey(e.target.value)}
              />
            </div>
            <ActionButton
              type="submit"
              size="sm"
              variant="primary"
              disabled={busy === 'gg-key' || !gateGrindKey.trim()}
            >
              Save to .env
            </ActionButton>
            {ggStatus?.configured && (
              <ActionButton
                type="button"
                size="sm"
                variant="ghost"
                disabled={busy === 'gg-remove'}
                onClick={() => void handleRemoveGateGrindKey()}
              >
                Remove
              </ActionButton>
            )}
          </form>
          <div className="flex-col" style={{ gap: '3px' }}>
            <span className="font-mono-tech text-dim" style={{ fontSize: '10px', lineHeight: 1.4 }}>
              Stored exclusively in {ggStatus?.envPath ?? 'server/.env'}. Exchanged in memory only; never saved to db.json or echoed to the browser.
            </span>
            {ggStatus?.lastSyncedAt && (
              <span className="font-mono-tech text-dim tabular-nums" style={{ fontSize: '10px', lineHeight: 1.4 }}>
                Last synced: {formatLocalDateTime(ggStatus.lastSyncedAt)}
              </span>
            )}
          </div>
        </PanelFrame>

        {canary && (
          <PanelFrame padding="sm" className="flex-col gap-2">
            <div className="flex-between flex-wrap gap-2">
              <div className="flex-row gap-2" style={{ alignItems: 'center' }}>
                <StatusDot color={canary.healthy ? 'olive' : 'amber'} />
                <strong style={{ fontSize: '12px' }}>GATE Grind Canary Health</strong>
              </div>
              <span className={`badge ${canary.healthy ? 'badge-olive' : 'badge-amber'}`}>
                {canary.healthy ? 'Schema Healthy' : `${canary.driftWarnings.length} Check(s) Attention`}
              </span>
            </div>
            <div className="flex-row gap-2 flex-wrap">
              {canary.checks.map((c) => (
                <span key={c.name} className={`badge ${c.ok ? 'badge-neutral' : 'badge-amber'}`} style={{ fontSize: '9.5px' }}>
                  {c.ok ? '✓' : '!'} {c.name}: {c.detail}
                </span>
              ))}
            </div>
          </PanelFrame>
        )}

        {syncAudit.length > 0 && (
          <PanelFrame padding="sm" className="flex-col gap-1">
            <span className="section-label-muted" style={{ fontSize: '9.5px' }}>SYNC AUDIT LOG &amp; ROLLBACK</span>
            {syncAudit.slice(0, 5).map((entry) => (
              <div key={entry.id} className="ui-list-item" style={{ padding: '7px 10px' }}>
                <div className="font-mono-tech tabular-nums" style={{ fontSize: '11px' }}>
                  <strong className="text-bright">{entry.source.toUpperCase()}</strong> · {formatLocalDateTime(entry.at)} · +{entry.added} / ~{entry.updated} / ={entry.kept}
                </div>
                {entry.snapshotBackupFilename && (
                  <ActionButton
                    size="sm"
                    variant="ghost"
                    onClick={() => void handleRestoreServerBackup(entry.snapshotBackupFilename!)}
                  >
                    Rollback
                  </ActionButton>
                )}
              </div>
            ))}
          </PanelFrame>
        )}
      </SurfaceCard>
      </div>

      {/* Backups, Restore & Demo Workspace */}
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
            onClick={() => void handleBackup()}
            disabled={busy === 'backup'}
          >
            <Database size={12} style={{ marginRight: '6px', verticalAlign: '-2px' }} />
            Create Server Backup
          </button>
          <button
            type="button"
            className="btn-rect hit-expand"
            onClick={() => void handleDownloadJson()}
          >
            <Download size={12} style={{ marginRight: '6px', verticalAlign: '-2px' }} />
            Export JSON Backup
          </button>
          <button
            type="button"
            className="btn-rect hit-expand"
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload size={12} style={{ marginRight: '6px', verticalAlign: '-2px' }} />
            Restore JSON File
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json"
            style={{ display: 'none' }}
            onChange={(e) => void handleRestoreFile(e)}
          />
          <div style={{ marginLeft: 'auto' }} className="flex-row gap-2 flex-wrap">
            <ActionButton size="sm" variant="primary" onClick={() => void onLoadDemo()}>
              <Sparkles size={12} />
              Load Demo Workspace
            </ActionButton>
            <ActionButton size="sm" variant="danger" onClick={() => setWipeConfirmOpen(true)}>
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
                      {b.createdAt.slice(0, 19).replace('T', ' ')} · {Math.round(b.sizeBytes / 1024)} KB
                    </div>
                  </div>
                  <div className="flex-row gap-1">
                    <ActionButton
                      size="sm"
                      variant="ghost"
                      className="hit-expand"
                      disabled={busy === 'verify'}
                      onClick={() => void handleVerifyBackup(b.filename)}
                    >
                      Verify
                    </ActionButton>
                    <ActionButton
                      size="sm"
                      variant="ghost"
                      className="hit-expand"
                      onClick={() => void handleRestoreServerBackup(b.filename)}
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
              <div className="flex-row gap-2" style={{ alignItems: 'center' }}>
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
                <span className="badge badge-neutral" style={{ fontSize: '9px' }}>
                  {diagnostics.retentionPolicy}
                </span>
              </div>
              <ActionButton
                size="sm"
                variant="ghost"
                disabled={busy === 'verify' || backups.length === 0}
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
                  GG: {diagnostics.syncFreshness.lastGateGrindSyncAt ? diagnostics.syncFreshness.lastGateGrindSyncAt.slice(0, 10) : 'never'} ·{' '}
                  TT: {diagnostics.syncFreshness.lastTickTickSyncAt ? diagnostics.syncFreshness.lastTickTickSyncAt.slice(0, 10) : 'never'}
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
        }}
      />
    </div>
  );
};
