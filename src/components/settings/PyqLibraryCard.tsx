import React, { useCallback, useEffect, useState } from 'react';
import type {
  AppSettings,
  BranchSyllabusSummary,
  GateBranchCode,
  PyqReleaseInfo,
  PyqStatusResponse,
} from '@shared/types';
import { api } from '@/utils/api';
import { ActionButton, PanelFrame, StatusDot, SurfaceCard } from '../ui';
import { Download, FolderOpen, RefreshCw, Trash2 } from 'lucide-react';

function fmtMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export interface PyqLibraryCardProps {
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<boolean | void>;
  onRefresh: () => Promise<void>;
  onNotify: (message: string, tone?: 'olive' | 'amber' | 'cobalt' | 'red') => void;
}

export const PyqLibraryCard: React.FC<PyqLibraryCardProps> = ({
  settings,
  onUpdateSettings,
  onRefresh,
  onNotify,
}) => {
  const [status, setStatus] = useState<PyqStatusResponse | null>(null);
  const [branches, setBranches] = useState<BranchSyllabusSummary[]>([]);
  const [primaryBranch, setPrimaryBranch] = useState<GateBranchCode>(settings.examBranch ?? 'CSE');
  const [secondaryBranch, setSecondaryBranch] = useState<string>(settings.secondaryBranch ?? '');
  const [applyMode, setApplyMode] = useState<'merge' | 'replace'>('merge');
  const [releases, setReleases] = useState<PyqReleaseInfo[]>([]);
  const [releaseSource, setReleaseSource] = useState<string>('');
  const [selectedUrls, setSelectedUrls] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState<string | null>(null);

  const pyqSettings = settings.pyqSettings ?? {
    includeSolutionsPdfs: false,
    showQuarantinedGa: false,
    dailyChallengeEnabled: true,
    dailyChallengeAutoPin: false,
    dailyChallengeMinutes: 30,
    dailyChallengeUntimed: false,
    includePartialPapers: false,
    customPresets: [],
  };

  const loadStatus = useCallback(async () => {
    try {
      const [sRes, bRes] = await Promise.all([
        api.get<PyqStatusResponse>('/pyq/status'),
        api.get<{ branches: BranchSyllabusSummary[] }>('/pyq/branches'),
      ]);
      setStatus(sRes);
      setBranches(bRes.branches ?? []);
    } catch {
      // ignore offline error
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const handleApplyBranch = async () => {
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

  const handleCheckReleases = async (forceRefresh = false) => {
    setBusy('releases');
    try {
      const res = await api.get<{ releases: PyqReleaseInfo[]; source: string }>(
        `/pyq/releases${forceRefresh ? '?refresh=1' : ''}`,
      );
      setReleases(res.releases ?? []);
      setReleaseSource(res.source);
      const nextSel = new Set<string>();
      for (const r of res.releases ?? []) {
        for (const a of r.assets) {
          if (a.preselected) nextSel.add(a.url);
        }
      }
      setSelectedUrls(nextSel);
      if ((res.releases ?? []).length === 0) {
        onNotify('Release fetching runs in local GateTrack mode (use sample bank in Demo).', 'amber');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not load GO-PDFs releases.', 'red');
    } finally {
      setBusy(null);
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
      const res = await api.post<{ questionCount: number; pdfCount: number }>('/pyq/fetch', {
        assets: assetsToDownload,
      });
      await Promise.all([loadStatus(), onRefresh()]);
      onNotify(`Downloaded & indexed ${res.questionCount} questions across ${res.pdfCount} PDFs.`, 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'PDF download failed.', 'red');
    } finally {
      setBusy(null);
    }
  };

  const handleReindex = async () => {
    setBusy('index');
    try {
      const res = await api.post<{ questionCount: number; pdfCount: number }>('/pyq/index', {});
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
      onNotify(`Reset legacy GateGrind counts (${res.totalLogsRemoved} logs cleared, ${res.targetsSynced} targets synced, backup created).`, 'olive');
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
              <option value="merge">Merge alongside existing</option>
              <option value="replace">Replace empty subjects</option>
            </select>
          </div>
          <div className="flex-between flex-wrap gap-2">
            <span className="font-mono-tech text-dim" style={{ fontSize: '10.5px' }}>
              Auto-creates a backup before applying. Subjects with existing lectures/DPPs/PYQs are never wiped.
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
              2. Official GATE Overflow Releases (`GATEOverflow/GO-PDFs`)
            </strong>
            <div className="flex-row gap-2 flex-wrap">
              <label className="font-mono-tech text-dim flex-row gap-1" style={{ fontSize: '10.5px', alignItems: 'center' }}>
                <input
                  type="checkbox"
                  checked={pyqSettings.includeSolutionsPdfs}
                  onChange={(e) =>
                    void onUpdateSettings({
                      pyqSettings: { ...pyqSettings, includeSolutionsPdfs: e.target.checked },
                    })
                  }
                />
                Include solutions PDFs
              </label>
              <ActionButton size="sm" variant="ghost" disabled={busy === 'releases'} onClick={() => void handleCheckReleases(true)}>
                <RefreshCw size={11} /> Check / Refresh
              </ActionButton>
            </div>
          </div>

          {releases.length > 0 && (
            <div className="flex-col gap-2">
              <div className="font-mono-tech text-dim" style={{ fontSize: '10px' }}>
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
                      <span className="badge badge-neutral tabular-nums" style={{ fontSize: '10px' }}>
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

          <div className="flex-between flex-wrap gap-2" style={{ paddingTop: '6px', borderTop: '1px solid var(--border-subtle)' }}>
            <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
              <StatusDot color={status?.localDirExists ? 'olive' : 'off'} />
              <span className="font-mono-tech text-dim" style={{ fontSize: '10.5px' }}>
                <FolderOpen size={11} style={{ verticalAlign: '-2px', marginRight: '4px' }} />
                Fetched: {status?.overview.fetchedPdfCount ?? 0} ({fmtMb(status?.overview.fetchedBytes ?? 0)}) · Local fallback: {status?.overview.localPdfCount ?? 0}
                {status?.localDirPath ? ` (${status.localDirPath})` : ''}
              </span>
            </div>
            <div className="flex-row gap-2">
              <ActionButton size="sm" variant="ghost" disabled={busy === 'index'} onClick={() => void handleReindex()}>
                <RefreshCw size={11} /> Re-index PDFs
              </ActionButton>
              <ActionButton size="sm" variant="danger" disabled={busy === 'clear' || (status?.overview.fetchedPdfCount ?? 0) === 0} onClick={() => void handleClearPdfs()}>
                <Trash2 size={11} /> Clear Downloaded PDFs
              </ActionButton>
            </div>
          </div>
        </PanelFrame>

        {/* Daily 15, GA Quarantine & Migrations */}
        <div className="flex-row gap-3 flex-wrap" style={{ alignItems: 'center' }}>
          <label className="font-mono-tech flex-row gap-1" style={{ fontSize: '11px', alignItems: 'center' }}>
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
          <label className="font-mono-tech flex-row gap-1" style={{ fontSize: '11px', alignItems: 'center' }}>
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
          {status?.dmSplitNeeded && (
            <ActionButton size="sm" variant="primary" disabled={busy === 'dm'} onClick={() => void handleSplitDm()}>
              Split DM from EM
            </ActionButton>
          )}
          {status?.legacyGateGrindDetected && (
            <ActionButton size="sm" variant="ghost" disabled={busy === 'legacy'} onClick={() => void handleResetLegacy()}>
              Reset Legacy GateGrind Counts
            </ActionButton>
          )}
        </div>
      </SurfaceCard>
    </div>
  );
};
