import React, { useCallback, useEffect, useState } from 'react';
import type {
  AppSettings,
  BranchSyllabusSummary,
  GateBranchCode,
  PyqReleaseInfo,
  PyqStatusResponse,
} from '@shared/types';
import {
  clampDailyChallengeMinutes,
  createDefaultPyqSettingsValue,
  MAX_DAILY_CHALLENGE_MINUTES,
  MIN_DAILY_CHALLENGE_MINUTES,
} from '@shared/services/pyqShared';
import { api } from '@/utils/api';
import { formatLocalDateTime } from '@/utils/format';
import { ActionButton, InfoTip, PanelFrame, StatusDot, SurfaceCard } from '../ui';
import { AlertTriangle, Download, Eye, FolderOpen, RefreshCw, Trash2 } from 'lucide-react';

interface AnswerOverrideRow {
  questionId: string;
  answerKey: string;
  questionType: string;
  marks: 1 | 2;
  updatedAt: string;
  note?: string;
  exam?: string;
  examYear?: number;
  subjectHint?: string;
  topicHint?: string;
  originalKey?: string;
}

function fmtMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export interface PyqLibraryCardProps {
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<boolean | void>;
  onRefresh: () => Promise<void>;
  onInspectQuestion?: (questionId: string) => void;
  onNotify: (message: string, tone?: 'olive' | 'amber' | 'cobalt' | 'red') => void;
}

export const PyqLibraryCard: React.FC<PyqLibraryCardProps> = ({
  settings,
  onUpdateSettings,
  onRefresh,
  onInspectQuestion,
  onNotify,
}) => {
  const [status, setStatus] = useState<PyqStatusResponse | null>(null);
  const [branches, setBranches] = useState<BranchSyllabusSummary[]>([]);
  const [overrides, setOverrides] = useState<AnswerOverrideRow[]>([]);
  const [showOverrides, setShowOverrides] = useState(false);
  const [showWarnings, setShowWarnings] = useState(false);
  const [primaryBranch, setPrimaryBranch] = useState<GateBranchCode>(settings.examBranch ?? 'CSE');
  const [secondaryBranch, setSecondaryBranch] = useState<string>(settings.secondaryBranch ?? '');
  const [applyMode, setApplyMode] = useState<'merge' | 'replace'>('merge');
  const [releases, setReleases] = useState<PyqReleaseInfo[]>([]);
  const [releaseSource, setReleaseSource] = useState<string>('');
  const [selectedUrls, setSelectedUrls] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState<string | null>(null);

  const pyqSettings = settings.pyqSettings ?? createDefaultPyqSettingsValue();

  useEffect(() => {
    setPrimaryBranch(settings.examBranch ?? 'CSE');
    setSecondaryBranch(settings.secondaryBranch ?? '');
  }, [settings.examBranch, settings.secondaryBranch]);

  const loadStatus = useCallback(async () => {
    try {
      const [sRes, bRes, oRes] = await Promise.all([
        api.get<PyqStatusResponse>('/pyq/status'),
        api.get<{ branches: BranchSyllabusSummary[] }>('/pyq/branches'),
        api.get<{ overrides: AnswerOverrideRow[] }>('/pyq/answer-overrides'),
      ]);
      setStatus(sRes);
      setBranches(bRes.branches ?? []);
      setOverrides(oRes.overrides ?? []);
    } catch {
      // ignore offline error
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  // Poll download/index progress while fetch or re-index is active (or server reports active job)
  useEffect(() => {
    const serverActive =
      status?.fetchProgress?.state === 'downloading' ||
      status?.fetchProgress?.state === 'verifying' ||
      status?.fetchProgress?.state === 'indexing';
    if (busy !== 'fetch' && busy !== 'index' && !serverActive) return;
    const interval = window.setInterval(() => {
      void api
        .get<PyqStatusResponse>('/pyq/status')
        .then((sRes) => setStatus(sRes))
        .catch(() => {});
    }, 600);
    return () => window.clearInterval(interval);
  }, [busy, status?.fetchProgress?.state]);

  const handleApplyBranch = async () => {
    if (applyMode === 'replace') {
      const confirmed = window.confirm(
        `Replace empty subjects with ${primaryBranch}${secondaryBranch ? ` + ${secondaryBranch}` : ''}?\n\nA backup is created automatically. Subjects that already have lectures, DPPs, or PYQs are preserved; only empty subjects are removed.`,
      );
      if (!confirmed) return;
    }
    setBusy('branch');
    try {
      const res = await api.post<{ addedSubjects: number; preservedSubjects: number }>('/pyq/apply-branch', {
        primaryBranch,
        secondaryBranch: secondaryBranch || undefined,
        mode: applyMode,
      });
      await Promise.all([onRefresh(), loadStatus()]);
      onNotify(
        `Applied ${primaryBranch}${secondaryBranch ? ` + ${secondaryBranch}` : ''} (${applyMode}): +${res.addedSubjects} added, ${res.preservedSubjects} preserved (backup created).`,
        'olive',
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Branch apply failed.', 'red');
    } finally {
      setBusy(null);
    }
  };

  const computePreselected = (list: PyqReleaseInfo[], includeSolutions: boolean): Set<string> => {
    const nextSel = new Set<string>();
    for (const r of list) {
      for (const a of r.assets) {
        if (a.role === 'solutions') {
          if (includeSolutions && a.branchTags.some((b) => b === primaryBranch || b === secondaryBranch)) {
            nextSel.add(a.url);
          }
        } else if (a.preselected) {
          nextSel.add(a.url);
        }
      }
    }
    return nextSel;
  };

  const handleCheckReleases = async (forceRefresh = false) => {
    setBusy('releases');
    try {
      const res = await api.get<{ releases: PyqReleaseInfo[]; source: string }>(
        `/pyq/releases${forceRefresh ? '?refresh=1' : ''}`,
        { timeoutMs: 25_000 },
      );
      const list = res.releases ?? [];
      setReleases(list);
      setReleaseSource(res.source);
      setSelectedUrls(computePreselected(list, pyqSettings.includeSolutionsPdfs));
      if (list.length === 0) {
        onNotify('Release fetching runs in local GateTrack mode (use sample bank in Demo).', 'amber');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not load GO-PDFs releases.', 'red');
    } finally {
      setBusy(null);
    }
  };

  const handleToggleIncludeSolutions = (checked: boolean) => {
    void onUpdateSettings({
      pyqSettings: { ...pyqSettings, includeSolutionsPdfs: checked },
    });
    if (releases.length > 0) {
      setSelectedUrls((prev) => {
        const next = new Set(prev);
        for (const r of releases) {
          for (const a of r.assets) {
            if (a.role !== 'solutions') continue;
            const matchesBranch =
              a.branchTags.length === 0 ||
              a.branchTags.some((b) => b === primaryBranch || b === secondaryBranch);
            if (checked && matchesBranch) next.add(a.url);
            if (!checked) next.delete(a.url);
          }
        }
        return next;
      });
    }
  };

  const handleFetchSelected = async () => {
    const assetsToDownload: Array<{
      releaseTag: string;
      name: string;
      url: string;
      sizeBytes: number;
      digest?: string;
    }> = [];
    for (const r of releases) {
      for (const a of r.assets) {
        if (selectedUrls.has(a.url)) {
          assetsToDownload.push({
            releaseTag: r.tag,
            name: a.name,
            url: a.url,
            sizeBytes: a.sizeBytes,
            digest: a.digest,
          });
        }
      }
    }
    if (assetsToDownload.length === 0) {
      onNotify('Select at least one PDF asset to download.', 'amber');
      return;
    }
    setBusy('fetch');
    try {
      const res = await api.post<{ questionCount: number; pdfCount: number }>(
        '/pyq/fetch',
        { assets: assetsToDownload },
        { timeoutMs: 300_000 },
      );
      await Promise.all([loadStatus(), onRefresh()]);
      onNotify(`Downloaded & indexed ${res.questionCount} questions across ${res.pdfCount} PDFs.`, 'olive');
    } catch (err) {
      await loadStatus();
      onNotify(err instanceof Error ? err.message : 'PDF download failed.', 'red');
    } finally {
      setBusy(null);
    }
  };

  const handleReindex = async () => {
    setBusy('index');
    try {
      const res = await api.post<{ questionCount: number; pdfCount: number }>(
        '/pyq/index',
        {},
        { timeoutMs: 300_000 },
      );
      await Promise.all([loadStatus(), onRefresh()]);
      onNotify(`Indexed ${res.questionCount} questions from ${res.pdfCount} PDFs.`, 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Indexing failed.', 'red');
    } finally {
      setBusy(null);
    }
  };

  const handleClearPdfs = async () => {
    setBusy('clear');
    try {
      const res = await api.delete<{ removedCount: number; freedBytes: number }>('/pyq/pdfs');
      await loadStatus();
      onNotify(`Cleared ${res.removedCount} PDF(s) (${fmtMb(res.freedBytes)}). All progress preserved.`, 'cobalt');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Clear failed.', 'red');
    } finally {
      setBusy(null);
    }
  };

  const handleDeleteOverride = async (questionId: string) => {
    try {
      await api.delete(`/pyq/answer-overrides/${encodeURIComponent(questionId)}`);
      await Promise.all([loadStatus(), onRefresh()]);
      onNotify('Removed verified key override.', 'cobalt');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed removing key override.', 'red');
    }
  };

  const handleSplitDm = async () => {
    setBusy('dm');
    try {
      const res = await api.post<{ applied: boolean; movedChapters: number; reason?: string }>('/pyq/migrate/split-dm', {});
      await Promise.all([loadStatus(), onRefresh()]);
      onNotify(
        res.applied ? `Split DM (${res.movedChapters} chapters, starts inactive, backup created).` : res.reason || 'Already split.',
        res.applied ? 'olive' : 'amber',
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'DM split failed.', 'red');
    } finally {
      setBusy(null);
    }
  };

  const handleResetLegacy = async () => {
    setBusy('legacy');
    try {
      const res = await api.post<{ totalLogsRemoved: number; targetsSynced: number }>('/pyq/migrate/reset-legacy-pyq', {});
      await Promise.all([loadStatus(), onRefresh()]);
      onNotify(`Reset old imported PYQ counts (${res.totalLogsRemoved} logs cleared, ${res.targetsSynced} targets synced, backup created).`, 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Reset failed.', 'red');
    } finally {
      setBusy(null);
    }
  };

  const selectedTotalBytes = releases.reduce(
    (sum, r) => sum + r.assets.filter((a) => selectedUrls.has(a.url)).reduce((s, a) => s + a.sizeBytes, 0),
    0,
  );

  const progress = status?.fetchProgress;
  const progressPct =
    progress && progress.bytesTotal > 0
      ? Math.min(100, Math.round((progress.bytesDone / progress.bytesTotal) * 100))
      : 0;
  const warnings = status?.warnings ?? [];

  return (
    <div data-tour="set-pyq-library-card">
      <SurfaceCard
        code="GATE OVERFLOW // PYQ PDF LIBRARY"
        title="Branch Syllabus & Official PDF Engine"
        status={status?.overview.hasIndex ? 'olive' : 'cobalt'}
        headerRight={
          <span className="badge badge-neutral tabular-nums">
            {status?.overview.totalQuestions ?? 0} Qs · {status?.overview.keyedQuestions ?? 0} keyed
          </span>
        }
      >
        {/* Branch Picker */}
        <PanelFrame padding="sm" className="flex-col gap-2">
          <strong className="font-mono-tech" style={{ fontSize: '12px' }}>
            1. Primary &amp; Optional Dual-Paper Branch
          </strong>
          <div className="grid-3" style={{ gap: '10px', alignItems: 'center' }}>
            <select
              className="field-select"
              aria-label="Primary exam branch"
              value={primaryBranch}
              onChange={(e) => setPrimaryBranch(e.target.value as GateBranchCode)}
            >
              {branches.map((b) => (
                <option key={b.code} value={b.code}>
                  {b.code} · {b.name}
                </option>
              ))}
            </select>
            <select
              className="field-select"
              aria-label="Secondary exam branch"
              value={secondaryBranch}
              onChange={(e) => setSecondaryBranch(e.target.value)}
            >
              <option value="">No secondary paper</option>
              {branches
                .filter((b) => b.code !== primaryBranch && b.code !== 'OTHER')
                .map((b) => (
                  <option key={b.code} value={b.code}>
                    + {b.code} · {b.shortName}
                  </option>
                ))}
            </select>
            <select
              className="field-select"
              aria-label="Branch apply mode"
              value={applyMode}
              onChange={(e) => setApplyMode(e.target.value as 'merge' | 'replace')}
            >
              <option value="merge">Merge alongside existing (keep all)</option>
              <option value="replace">Replace empty subjects (confirm)</option>
            </select>
          </div>
          <div className="flex-between flex-wrap gap-2">
            <span className="font-mono-tech text-dim" style={{ fontSize: '11px' }}>
              {applyMode === 'merge'
                ? 'Merge adds missing branch subjects alongside your existing syllabus. Auto-backup created.'
                : 'Replace removes empty subjects not in the selected branch(es). Subjects with progress are never wiped.'}
            </span>
            <ActionButton size="sm" variant="primary" disabled={busy === 'branch'} onClick={() => void handleApplyBranch()}>
              Apply Branch Syllabus
            </ActionButton>
          </div>
        </PanelFrame>

        {/* Fetch GO-PDFs */}
        <PanelFrame padding="sm" className="flex-col gap-2">
          <div className="flex-between flex-wrap gap-2">
            <strong className="font-mono-tech" style={{ fontSize: '12px' }}>
              2. Official GATE Overflow Releases (GATEOverflow/GO-PDFs)
            </strong>
            <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
              <span className="flex-row gap-1" style={{ alignItems: 'center' }}>
                <label
                  className="font-mono-tech text-dim flex-row gap-1"
                  style={{ fontSize: '11px', alignItems: 'center' }}
                >
                  <input
                    type="checkbox"
                    checked={pyqSettings.includeSolutionsPdfs}
                    onChange={(e) => handleToggleIncludeSolutions(e.target.checked)}
                  />
                  Include solutions PDFs
                </label>
                <InfoTip
                  align="end"
                  label="About Include solutions PDFs"
                  text="Also preselect companion solutions PDFs when available for your branch."
                />
              </span>
              <span className="flex-row gap-1" style={{ alignItems: 'center' }}>
                <ActionButton
                  size="sm"
                  variant="primary"
                  disabled={busy === 'releases'}
                  onClick={() => void handleCheckReleases(false)}
                >
                  Check Releases
                </ActionButton>
                <ActionButton
                  size="sm"
                  variant="ghost"
                  disabled={busy === 'releases'}
                  onClick={() => void handleCheckReleases(true)}
                >
                  <RefreshCw size={11} /> Refresh
                </ActionButton>
                <InfoTip
                  align="end"
                  label="About Check Releases and Refresh"
                  text="Check Releases uses a 6-hour metadata cache; Refresh bypasses the cache and queries GitHub directly."
                />
              </span>
            </div>
          </div>

          {releases.length > 0 && (
            <div className="flex-col gap-2">
              <div className="font-mono-tech text-dim" style={{ fontSize: '11px' }}>
                Source: {releaseSource || 'cache'} (6h TTL) · Selected: {selectedUrls.size} asset(s) · {fmtMb(selectedTotalBytes)}
              </div>
              <div className="flex-col gap-1" style={{ maxHeight: '210px', overflowY: 'auto' }}>
                {releases.slice(0, 12).map((r) =>
                  r.assets.map((a) => (
                    <label
                      key={a.url}
                      className="ui-list-item flex-between gap-2"
                      style={{ padding: '6px 10px', cursor: 'pointer' }}
                    >
                      <span className="flex-row gap-2" style={{ alignItems: 'center' }}>
                        <input
                          type="checkbox"
                          checked={selectedUrls.has(a.url)}
                          onChange={(e) => {
                            setSelectedUrls((prev) => {
                              const next = new Set(prev);
                              if (e.target.checked) next.add(a.url);
                              else next.delete(a.url);
                              return next;
                            });
                          }}
                        />
                        <span className="font-mono-tech" style={{ fontSize: '11.5px' }}>
                          {r.tag} / <strong>{a.name}</strong>
                        </span>
                      </span>
                      <span className="badge badge-neutral tabular-nums" style={{ fontSize: '11px' }}>
                        {fmtMb(a.sizeBytes)}
                      </span>
                    </label>
                  )),
                )}
              </div>
              <ActionButton size="sm" variant="primary" status="olive" disabled={busy === 'fetch' || selectedUrls.size === 0} onClick={() => void handleFetchSelected()}>
                <Download size={12} />
                {busy === 'fetch' ? 'Downloading & Indexing…' : `Fetch & Index (${fmtMb(selectedTotalBytes)})`}
              </ActionButton>
            </div>
          )}

          {/* Live Download / Indexing Progress Bar */}
          {(busy === 'fetch' ||
            busy === 'index' ||
            progress?.state === 'downloading' ||
            progress?.state === 'verifying' ||
            progress?.state === 'indexing') &&
            progress && (
            <div className="flex-col gap-1" style={{ paddingTop: '6px' }}>
              <div className="flex-between font-mono-tech text-dim tabular-nums" style={{ fontSize: '11px' }}>
                <span>
                  {progress.message || progress.state}
                  {progress.currentAsset ? ` · ${progress.currentAsset}` : ''}
                </span>
                <span>
                  {progress.bytesTotal > 0
                    ? `${fmtMb(progress.bytesDone)} / ${fmtMb(progress.bytesTotal)} (${progressPct}%)`
                    : progress.state.toUpperCase()}
                </span>
              </div>
              <div
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={progressPct}
                style={{
                  width: '100%',
                  height: '6px',
                  borderRadius: 'var(--radius-panel)',
                  background: 'var(--bg-canvas)',
                  border: '1px solid var(--border-subtle)',
                  overflow: 'hidden',
                }}
              >
                <div
                  style={{
                    width: `${progress.bytesTotal > 0 ? progressPct : 100}%`,
                    height: '100%',
                    background: progress.state === 'indexing' ? 'var(--status-warning)' : 'var(--control-selected-line)',
                    transition: 'width 180ms ease',
                  }}
                />
              </div>
            </div>
          )}

          <div className="flex-between flex-wrap gap-2" style={{ paddingTop: '6px', borderTop: '1px solid var(--border-subtle)' }}>
            <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
              <StatusDot color={status?.localDirExists ? 'olive' : 'off'} />
              <span className="font-mono-tech text-dim" style={{ fontSize: '11px' }}>
                <FolderOpen size={11} style={{ verticalAlign: '-2px', marginRight: '4px' }} />
                Fetched: {status?.overview.fetchedPdfCount ?? 0} ({fmtMb(status?.overview.fetchedBytes ?? 0)}) · Local fallback: {status?.overview.localPdfCount ?? 0}
                {status?.localDirPath ? ` (${status.localDirPath})` : ''}
              </span>
            </div>
            <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
              <span className="flex-row gap-1" style={{ alignItems: 'center' }}>
                <ActionButton
                  size="sm"
                  variant="ghost"
                  disabled={busy === 'index' || busy === 'fetch'}
                  onClick={() => void handleReindex()}
                >
                  <RefreshCw size={11} /> {busy === 'index' ? 'Indexing…' : 'Re-index PDFs'}
                </ActionButton>
                <InfoTip
                  align="end"
                  label="About Re-index PDFs"
                  text="Scans downloaded PDFs (and optional read-only GATE_RESOURCES_DIR fallback) to rebuild the local question index."
                />
              </span>
              <span className="flex-row gap-1" style={{ alignItems: 'center' }}>
                <ActionButton
                  size="sm"
                  variant="danger"
                  disabled={busy === 'clear' || (status?.overview.fetchedPdfCount ?? 0) === 0}
                  onClick={() => void handleClearPdfs()}
                >
                  <Trash2 size={11} /> Clear Downloaded PDFs
                </ActionButton>
                <InfoTip
                  align="end"
                  label="About Clear Downloaded PDFs"
                  text="Deletes downloaded PDFs to free disk space while keeping all progress, test history, and verified keys."
                />
              </span>
            </div>
          </div>
        </PanelFrame>

        {/* Daily 15, GA Quarantine & Migrations */}
        <PanelFrame padding="sm" className="flex-col gap-2">
          <strong className="font-mono-tech" style={{ fontSize: '12px' }}>
            3. Daily 15, Quarantine &amp; Maintenance
          </strong>
          <div className="flex-row gap-3 flex-wrap" style={{ alignItems: 'center' }}>
            <label className="font-mono-tech flex-row gap-1" style={{ fontSize: '11px', alignItems: 'center' }}>
              <input
                type="checkbox"
                checked={pyqSettings.dailyChallengeEnabled}
                onChange={(e) =>
                  void onUpdateSettings({
                    pyqSettings: { ...pyqSettings, dailyChallengeEnabled: e.target.checked },
                  })
                }
              />
              Enable Daily 15
            </label>
            <label className="font-mono-tech flex-row gap-1" style={{ fontSize: '11px', alignItems: 'center' }}>
              Duration (min):
              <input
                type="number"
                className="field-input tabular-nums"
                style={{ width: '64px', padding: '2px 6px', fontSize: '11px' }}
                min={MIN_DAILY_CHALLENGE_MINUTES}
                max={MAX_DAILY_CHALLENGE_MINUTES}
                value={pyqSettings.dailyChallengeMinutes}
                onChange={(e) =>
                  void onUpdateSettings({
                    pyqSettings: {
                      ...pyqSettings,
                      dailyChallengeMinutes: clampDailyChallengeMinutes(e.target.value),
                    },
                  })
                }
              />
            </label>
            <span className="flex-row gap-1" style={{ alignItems: 'center' }}>
              <label
                className="font-mono-tech flex-row gap-1"
                style={{ fontSize: '11px', alignItems: 'center' }}
              >
                <input
                  type="checkbox"
                  checked={pyqSettings.dailyChallengeAutoPin}
                  onChange={(e) =>
                    void onUpdateSettings({
                      pyqSettings: { ...pyqSettings, dailyChallengeAutoPin: e.target.checked },
                    })
                  }
                />
                Auto-pin Daily 15 in Timetable
              </label>
              <InfoTip
                label="About Auto-pin Daily 15"
                text="Automatically adds today's Daily 15 block to your Timetable."
              />
            </span>
            <label className="font-mono-tech flex-row gap-1" style={{ fontSize: '11px', alignItems: 'center' }}>
              <input
                type="checkbox"
                checked={pyqSettings.dailyChallengeUntimed}
                onChange={(e) =>
                  void onUpdateSettings({
                    pyqSettings: { ...pyqSettings, dailyChallengeUntimed: e.target.checked },
                  })
                }
              />
              Untimed Daily 15
            </label>
            <span className="flex-row gap-1" style={{ alignItems: 'center' }}>
              <label
                className="font-mono-tech flex-row gap-1"
                style={{ fontSize: '11px', alignItems: 'center' }}
              >
                <input
                  type="checkbox"
                  checked={pyqSettings.showQuarantinedGa}
                  onChange={(e) =>
                    void onUpdateSettings({
                      pyqSettings: { ...pyqSettings, showQuarantinedGa: e.target.checked },
                    })
                  }
                />
                Show quarantined GA topics
              </label>
              <InfoTip
                label="About Show quarantined GA topics"
                text="Shows out-of-syllabus General Aptitude topics that are hidden by default."
              />
            </span>
            {status?.dmSplitNeeded && (
              <span className="flex-row gap-1" style={{ alignItems: 'center' }}>
                <ActionButton
                  size="sm"
                  variant="primary"
                  disabled={busy === 'dm'}
                  onClick={() => void handleSplitDm()}
                >
                  Split DM from EM
                </ActionButton>
                <InfoTip
                  align="end"
                  label="About Split DM from EM"
                  text="Separates Discrete Mathematics chapters into their own inactive subject (creates a backup first)."
                />
              </span>
            )}
            {status?.legacyGateGrindDetected && (
              <span className="flex-row gap-1" style={{ alignItems: 'center' }}>
                <ActionButton
                  size="sm"
                  variant="ghost"
                  disabled={busy === 'legacy'}
                  onClick={() => void handleResetLegacy()}
                >
                  Reset Old Imported PYQ Counts
                </ActionButton>
                <InfoTip
                  align="end"
                  label="About Reset Old Imported PYQ Counts"
                  text="Removes legacy imported PYQ logs and sync targets while keeping manual logs (creates a backup first)."
                />
              </span>
            )}
          </div>
        </PanelFrame>

        {/* Self-Check Verified Keys & Crop Warnings */}
        <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
          <span className="flex-row gap-1" style={{ alignItems: 'center' }}>
            <ActionButton
              size="sm"
              variant="ghost"
              aria-expanded={showOverrides}
              onClick={() => setShowOverrides((v) => !v)}
            >
              Self-Check Verified Keys ({overrides.length})
            </ActionButton>
            <InfoTip
              label="About Self-Check Verified Keys"
              text="View or delete answer keys you manually saved or overrode."
            />
          </span>
          <span className="flex-row gap-1" style={{ alignItems: 'center' }}>
            <ActionButton
              size="sm"
              variant="ghost"
              aria-expanded={showWarnings}
              onClick={() => setShowWarnings((v) => !v)}
            >
              <AlertTriangle size={11} /> Index Warnings ({warnings.length})
            </ActionButton>
            <InfoTip
              label="About Index Warnings"
              text="View crop-clamp or parse warnings from the last indexing run."
            />
          </span>
        </div>

        {showOverrides && (
          <PanelFrame padding="sm" className="flex-col gap-2">
            <strong className="font-mono-tech" style={{ fontSize: '12px' }}>
              Verified Answer Key Overrides ({overrides.length})
            </strong>
            {overrides.length === 0 ? (
              <span className="font-mono-tech text-dim" style={{ fontSize: '11px' }}>
                No user-verified answer overrides saved yet.
              </span>
            ) : (
              <div className="flex-col gap-1" style={{ maxHeight: '220px', overflowY: 'auto' }}>
                {overrides.map((ov) => (
                  <div key={ov.questionId} className="ui-list-item flex-between gap-2" style={{ padding: '6px 10px' }}>
                    <div style={{ minWidth: 0 }}>
                      <div className="font-mono-tech" style={{ fontSize: '11.5px', fontWeight: 700 }}>
                        {ov.questionId}{' '}
                        <span className="badge badge-olive" style={{ fontSize: '11px' }}>
                          {ov.answerKey}
                        </span>{' '}
                        <span className="badge badge-neutral" style={{ fontSize: '11px' }}>
                          {ov.questionType} · {ov.marks}M
                        </span>
                      </div>
                      <div className="font-mono-tech text-dim" style={{ fontSize: '11px' }}>
                        {ov.subjectHint ?? 'Unknown'}
                        {ov.topicHint ? ` · ${ov.topicHint}` : ''}
                        {ov.examYear ? ` · ${ov.exam ?? 'GATE'} ${ov.examYear}` : ''}
                        {` · ${formatLocalDateTime(ov.updatedAt)}`}
                        {ov.note ? ` · ${ov.note}` : ''}
                      </div>
                    </div>
                    <div className="flex-row gap-1">
                      {onInspectQuestion && (
                        <ActionButton
                          size="sm"
                          variant="ghost"
                          title="Inspect question in bank"
                          onClick={() => onInspectQuestion(ov.questionId)}
                        >
                          <Eye size={11} /> Inspect
                        </ActionButton>
                      )}
                      <ActionButton
                        size="sm"
                        variant="ghost"
                        aria-label={`Delete override ${ov.questionId}`}
                        onClick={() => void handleDeleteOverride(ov.questionId)}
                      >
                        <Trash2 size={11} />
                      </ActionButton>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </PanelFrame>
        )}

        {showWarnings && (
          <PanelFrame padding="sm" className="flex-col gap-2">
            <strong className="font-mono-tech" style={{ fontSize: '12px' }}>
              Indexer Warnings ({warnings.length})
            </strong>
            {warnings.length === 0 ? (
              <span className="font-mono-tech text-dim" style={{ fontSize: '11px' }}>
                No crop-clamp or parse warnings reported.
              </span>
            ) : (
              <div className="flex-col gap-1" style={{ maxHeight: '220px', overflowY: 'auto' }}>
                {warnings.slice(0, 60).map((w, i) => (
                  <div key={`${w.code}-${w.questionId ?? i}`} className="ui-list-item flex-between gap-2" style={{ padding: '6px 10px' }}>
                    <div style={{ minWidth: 0 }}>
                      <span className="badge badge-amber" style={{ fontSize: '11px', marginRight: '6px' }}>
                        {w.code}
                      </span>
                      <span className="font-mono-tech" style={{ fontSize: '11px' }}>
                        {w.message}
                      </span>
                    </div>
                    {w.questionId && onInspectQuestion && (
                      <ActionButton
                        size="sm"
                        variant="ghost"
                        onClick={() => onInspectQuestion(w.questionId!)}
                      >
                        <Eye size={11} /> Inspect
                      </ActionButton>
                    )}
                  </div>
                ))}
              </div>
            )}
          </PanelFrame>
        )}
      </SurfaceCard>
    </div>
  );
};
