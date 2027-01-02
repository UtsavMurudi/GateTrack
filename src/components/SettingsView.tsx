import React, { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AppMeta,
  AppSettings,
  BackupInfo,
  DiagnosticsReport,
  UpdateCheckStatus,
  UpdateJobStatus,
} from '@shared/types';
import {
  DEFAULT_STUDY_DAY_END_MINUTE,
  DEFAULT_STUDY_DAY_START_MINUTE,
  MIN_STUDY_DAY_DURATION_MINUTES,
  resolveStudyDayWindow,
} from '@shared/services/validation';
import { api } from '@/utils/api';
import {
  formatLocalDateTime,
  formatMinuteOfDay,
  formatMinutes,
  getLocalTodayIso,
  minutesToTimeInput,
  timeInputToMinutes,
  triggerTextDownload,
} from '@/utils/format';
import {
  SurfaceCard,
  RangeSlider,
  FieldInput,
  InfoTip,
  StatusDot,
  ActionButton,
  ConfirmModal,
} from './ui';
import { PyqLibraryCard } from './settings/PyqLibraryCard';
import { BackupsDiagnosticsCard } from './settings/BackupsDiagnosticsCard';
import { Database, Download, ExternalLink, Play, RefreshCw } from 'lucide-react';

export interface SettingsViewProps {
  settings: AppSettings;
  meta: AppMeta;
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
  const [studyStartInput, setStudyStartInput] = useState(() =>
    minutesToTimeInput(settings.studyDayStartMinute ?? DEFAULT_STUDY_DAY_START_MINUTE),
  );
  const [studyEndInput, setStudyEndInput] = useState(() =>
    minutesToTimeInput(settings.studyDayEndMinute ?? DEFAULT_STUDY_DAY_END_MINUTE),
  );
  const [draftWeekdayCapMin, setDraftWeekdayCapMin] = useState(settings.weekdayCapacityMinutes);
  const [draftWeekendCapMin, setDraftWeekendCapMin] = useState(settings.weekendCapacityMinutes);
  const [draftDailyEffortMin, setDraftDailyEffortMin] = useState(settings.dailyEffortTargetMinutes);
  const [draftDesiredRetention, setDraftDesiredRetention] = useState(settings.srDesiredRetention ?? 0.9);
  const [draftWeights, setDraftWeights] = useState(settings.masteryWeights);
  const [backups, setBackups] = useState<BackupInfo[]>([]);
  const [diagnostics, setDiagnostics] = useState<DiagnosticsReport | null>(null);
  const [healthInfo, setHealthInfo] = useState<{
    version?: string;
    gitSha?: string | null;
    startedAt?: string;
    distServerMtime?: string | null;
  } | null>(null);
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
    setStudyStartInput(
      minutesToTimeInput(settings.studyDayStartMinute ?? DEFAULT_STUDY_DAY_START_MINUTE),
    );
  }, [settings.studyDayStartMinute]);

  useEffect(() => {
    setStudyEndInput(
      minutesToTimeInput(settings.studyDayEndMinute ?? DEFAULT_STUDY_DAY_END_MINUTE),
    );
  }, [settings.studyDayEndMinute]);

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

  const parsedStudyStart = timeInputToMinutes(studyStartInput);
  const parsedStudyEnd = timeInputToMinutes(studyEndInput);
  const previewStudyWindow =
    parsedStudyStart !== null && parsedStudyEnd !== null
      ? resolveStudyDayWindow(parsedStudyStart, parsedStudyEnd === 0 ? 1440 : parsedStudyEnd)
      : null;
  const studyWindowError =
    parsedStudyStart === null || parsedStudyEnd === null
      ? 'Enter valid Start and End times.'
      : previewStudyWindow && previewStudyWindow.configuredDurationMinutes < MIN_STUDY_DAY_DURATION_MINUTES
        ? `Window must be at least ${MIN_STUDY_DAY_DURATION_MINUTES} minutes (or equal Start and End for a 24h cycle).`
        : null;
  const isDefaultStudyWindow =
    (settings.studyDayStartMinute ?? DEFAULT_STUDY_DAY_START_MINUTE) === DEFAULT_STUDY_DAY_START_MINUTE &&
    (settings.studyDayEndMinute ?? DEFAULT_STUDY_DAY_END_MINUTE) === DEFAULT_STUDY_DAY_END_MINUTE;

  const handleSaveStudyWindow = async () => {
    if (studyWindowError || parsedStudyStart === null || parsedStudyEnd === null) return;
    setBusy('study-window');
    try {
      const normalizedEnd = parsedStudyEnd === 0 ? 1440 : parsedStudyEnd;
      const ok = await onUpdateSettings({
        studyDayStartMinute: parsedStudyStart,
        studyDayEndMinute: normalizedEnd,
      });
      if (ok !== false) {
        onNotify('Study day window saved.', 'olive');
      }
    } finally {
      setBusy(null);
    }
  };

  const handleResetStudyWindow = async () => {
    setStudyStartInput(minutesToTimeInput(DEFAULT_STUDY_DAY_START_MINUTE));
    setStudyEndInput(minutesToTimeInput(DEFAULT_STUDY_DAY_END_MINUTE));
    setBusy('study-window');
    try {
      const ok = await onUpdateSettings({
        studyDayStartMinute: DEFAULT_STUDY_DAY_START_MINUTE,
        studyDayEndMinute: DEFAULT_STUDY_DAY_END_MINUTE,
      });
      if (ok !== false) {
        onNotify('Study day window reset to 6:00 AM – 12:00 AM.', 'olive');
      }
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
                hint="Used for daily cutoffs & Study Clock"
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

            <div className="flex-col gap-2">
              <div className="grid-2">
                <FieldInput
                  label="Study Day Start"
                  type="time"
                  value={studyStartInput}
                  onChange={(e) => setStudyStartInput(e.target.value)}
                  hint="Default: 6:00 AM"
                />
                <FieldInput
                  label="Study Day End"
                  type="time"
                  value={studyEndInput}
                  onChange={(e) => setStudyEndInput(e.target.value)}
                  hint="Default: 12:00 AM (≤ start wraps next day)"
                />
              </div>
              {studyWindowError ? (
                <span className="font-mono-tech text-red" style={{ fontSize: '11px' }}>
                  {studyWindowError}
                </span>
              ) : previewStudyWindow ? (
                <span className="font-mono-tech text-muted" style={{ fontSize: '11px' }}>
                  {previewStudyWindow.configuredDurationMinutes === 1440
                    ? `24h cycle · ${formatMinuteOfDay(previewStudyWindow.startMinute)} – ${formatMinuteOfDay(previewStudyWindow.configuredEndMinute, { showNextDay: previewStudyWindow.wrapsMidnightConfigured })}`
                    : `${formatMinutes(previewStudyWindow.configuredDurationMinutes)} window · ${formatMinuteOfDay(previewStudyWindow.startMinute)} – ${formatMinuteOfDay(previewStudyWindow.configuredEndMinute, { showNextDay: previewStudyWindow.wrapsMidnightConfigured })}`}
                  {' · Timing tape only'}
                </span>
              ) : null}
              <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
                <ActionButton
                  size="sm"
                  variant="primary"
                  disabled={busy === 'study-window' || Boolean(studyWindowError)}
                  onClick={() => void handleSaveStudyWindow()}
                >
                  Save Study Window
                </ActionButton>
                {(!isDefaultStudyWindow ||
                  parsedStudyStart !== DEFAULT_STUDY_DAY_START_MINUTE ||
                  (parsedStudyEnd !== 0 && parsedStudyEnd !== DEFAULT_STUDY_DAY_END_MINUTE)) && (
                  <button
                    type="button"
                    className="btn-rect hit-expand"
                    disabled={busy === 'study-window'}
                    onClick={() => void handleResetStudyWindow()}
                  >
                    Reset to Default (6:00 AM – 12:00 AM)
                  </button>
                )}
              </div>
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

        {/* Mastery Weights (40/20/40) */}
        <div className="col-span-6" data-tour="set-weights-card" style={{ display: 'flex', flexDirection: 'column' }}>
          <SurfaceCard
            className="flex-1"
            code="WEIGHTS"
            title="Mastery Weights"
            status="cobalt"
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
