import React, { useCallback, useEffect, useState } from 'react';
import type {
  PwAutoJobState,
  SourceKind,
  SourceSwitchMode,
  Subject,
} from '@shared/types';
import { api } from '@/utils/api';
import {
  FieldInput,
  FieldSelect,
  PanelFrame,
  StatusDot,
  ActionButton,
  Modal,
  type StatusTone,
} from './ui';
import {
  PW_BOOKMARKLET_URL,
  GATEGRIND_BOOKMARKLET_URL,
} from '../../extension/bookmarklets.js';
import {
  Bookmark,
  Compass,
  Copy,
  ExternalLink,
  FileText,
  Layers,
  Play,
  Square,
} from 'lucide-react';

export interface PwAutoSyncModalProps {
  open: boolean;
  onClose: () => void;
  subjects: Subject[];
  initialSubjectId?: string;
  initialMode?: 'batch' | 'khazana' | 'pw' | 'gategrind';
  onPreviewReady: (previewId: string) => void;
  onSourcePinned: () => void;
  onOpenSyncModal?: () => void;
  onNotify: (message: string, tone?: 'olive' | 'amber' | 'cobalt' | 'red') => void;
}

function ledForStatus(status: PwAutoJobState['status']): StatusTone {
  switch (status) {
    case 'done':
      return 'olive';
    case 'scanning':
    case 'launching':
      return 'cobalt';
    case 'awaiting_login':
    case 'paused_captcha':
    case 'cancelled':
      return 'amber';
    case 'error':
      return 'red';
    default:
      return 'off';
  }
}

export const PwAutoSyncModal: React.FC<PwAutoSyncModalProps> = ({
  open,
  onClose,
  subjects,
  initialSubjectId,
  initialMode = 'pw',
  onPreviewReady,
  onSourcePinned,
  onOpenSyncModal,
  onNotify,
}) => {
  const resolveInitialTab = (
    mode: PwAutoSyncModalProps['initialMode'],
  ): 'pw' | 'gategrind' | 'khazana' => {
    if (mode === 'gategrind') return 'gategrind';
    if (mode === 'khazana') return 'khazana';
    return 'pw';
  };

  const [job, setJob] = useState<PwAutoJobState | null>(null);
  const [tab, setTab] = useState<'pw' | 'gategrind' | 'khazana'>(() =>
    resolveInitialTab(initialMode),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [selectedSubjectId, setSelectedSubjectId] = useState(initialSubjectId || '');
  const [sourceKind, setSourceKind] = useState<SourceKind>('khazana');
  const [facultyName, setFacultyName] = useState('');
  const [programLabel, setProgramLabel] = useState('');
  const [manualUrl, setManualUrl] = useState('');
  const [switchMode, setSwitchMode] = useState<SourceSwitchMode>('merge_keep_progress');
  const [lastOpenedPreviewId, setLastOpenedPreviewId] = useState<string | null>(null);

  const fetchStatus = useCallback(async () => {
    try {
      const next = await api.get<PwAutoJobState>('/sync/auto/status');
      setJob(next);
      return next;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setTab(resolveInitialTab(initialMode));
    if (initialSubjectId) {
      setSelectedSubjectId(initialSubjectId);
      const found = subjects.find((s) => s.id === initialSubjectId);
      if (found?.sourceBinding) {
        setSourceKind(found.sourceBinding.kind);
        setFacultyName(found.sourceBinding.facultyName ?? '');
        setProgramLabel(found.sourceBinding.programLabel ?? '');
        setSwitchMode(found.sourceBinding.switchMode);
        setManualUrl(found.sourceBinding.sourceUrl ?? '');
      }
    } else if (!selectedSubjectId && subjects.length > 0) {
      setSelectedSubjectId(subjects[0].id);
    }
    setError(null);
    void fetchStatus();
  }, [open, initialMode, initialSubjectId, subjects, fetchStatus, selectedSubjectId]);

  useEffect(() => {
    if (!open) return;
    const isActive =
      job?.status === 'launching' ||
      job?.status === 'awaiting_login' ||
      job?.status === 'scanning';
    if (!isActive) return;
    const interval = setInterval(() => {
      void fetchStatus().then((next) => {
        if (
          next &&
          next.status === 'done' &&
          next.previewId &&
          next.previewId !== lastOpenedPreviewId
        ) {
          setLastOpenedPreviewId(next.previewId);
          onPreviewReady(next.previewId);
        }
      });
    }, 1500);
    return () => clearInterval(interval);
  }, [open, job?.status, fetchStatus, lastOpenedPreviewId, onPreviewReady]);

  const handleCopyBookmarklet = async (label: string, url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      onNotify(`Copied ${label} bookmarklet URL to clipboard.`, 'olive');
    } catch {
      onNotify('Clipboard unavailable — drag the bookmarklet link to your bookmarks bar instead.', 'amber');
    }
  };

  const handleLaunch = async (target: 'pw' | 'gategrind') => {
    setBusy(true);
    setError(null);
    try {
      const next = await api.post<PwAutoJobState>('/sync/auto/launch', {
        target,
        url: target === 'pw' && manualUrl.trim() ? manualUrl.trim() : undefined,
      });
      setJob(next);
      if (next.status === 'error' && next.error) {
        setError(next.error);
      } else {
        onNotify(
          target === 'pw'
            ? 'Chrome sync window opened. Log in normally once if prompted.'
            : 'Chrome sync window opened on The GATE Grind.',
          'cobalt',
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to launch Chrome sync window.');
    } finally {
      setBusy(false);
    }
  };

  const handlePinSource = async (scanNow: boolean) => {
    if (!selectedSubjectId) {
      setError('Select a subject first.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await api.post<{ jobState: PwAutoJobState }>('/sync/auto/pin', {
        subjectId: selectedSubjectId,
        kind: sourceKind,
        facultyName: facultyName.trim() || undefined,
        programLabel: programLabel.trim() || undefined,
        sourceUrl: manualUrl.trim() || undefined,
        switchMode,
        scanNow,
      });
      setJob(res.jobState);
      onSourcePinned();
      onNotify(
        `Pinned ${sourceKind === 'khazana' ? 'Khazana' : 'Batch'} source${facultyName.trim() ? ` (${facultyName.trim()})` : ''}.`,
        'olive',
      );
      if (res.jobState.previewId && scanNow) {
        setLastOpenedPreviewId(res.jobState.previewId);
        onPreviewReady(res.jobState.previewId);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to pin source.');
    } finally {
      setBusy(false);
    }
  };

  const handleCancel = async () => {
    setBusy(true);
    try {
      const next = await api.post<PwAutoJobState>('/sync/auto/cancel', {});
      setJob(next);
      onNotify('Auto-sync cancelled and browser closed.', 'amber');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to cancel scan.');
    } finally {
      setBusy(false);
    }
  };

  const isScanning = job?.status === 'scanning' || job?.status === 'launching';

  return (
    <Modal
      open={open}
      onClose={onClose}
      code="PW & GATE GRIND SYNC"
      title="Sync PW.live & The GATE Grind"
      status={job ? ledForStatus(job.status) : 'cobalt'}
      width="xl"
      footer={
        <div className="flex-between" style={{ width: '100%', flexWrap: 'wrap', gap: '8px' }}>
          <span className="font-mono-tech text-dim" style={{ fontSize: '10px' }}>
            READ-ONLY · ZERO PASSWORD/OTP/TOKEN STORAGE · GATE GRIND TOKEN STAYS IN SITE TAB
          </span>
          <div className="flex-row gap-2">
            {job?.browserOpen && (
              <ActionButton variant="danger" size="sm" onClick={() => void handleCancel()} disabled={busy}>
                <Square size={12} />
                Stop / Close Chrome
              </ActionButton>
            )}
            <ActionButton variant="ghost" size="sm" onClick={onClose}>
              Close
            </ActionButton>
          </div>
        </div>
      }
    >
      <div className="flex-col gap-3">
        <div className="flex-between flex-wrap gap-2">
          <div className="ui-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'pw'}
              className={`ui-tab ${tab === 'pw' ? 'active' : ''}`}
              onClick={() => setTab('pw')}
            >
              <span className="flex-row gap-1">
                <Compass size={13} />
                PW.live (Zen Browser)
              </span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'gategrind'}
              className={`ui-tab ${tab === 'gategrind' ? 'active' : ''}`}
              onClick={() => setTab('gategrind')}
            >
              <span className="flex-row gap-1">
                <Layers size={13} />
                GATE Grind Sync
              </span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'khazana'}
              className={`ui-tab ${tab === 'khazana' ? 'active' : ''}`}
              onClick={() => setTab('khazana')}
            >
              <span className="flex-row gap-1">
                <Bookmark size={13} />
                Khazana / Pin URL
              </span>
            </button>
          </div>

          <div className="flex-row gap-2">
            <span className="badge badge-neutral font-mono-tech">
              <StatusDot color={job ? ledForStatus(job.status) : 'off'} pulse={isScanning} />
              {(job?.status ?? 'idle').replace('_', ' ').toUpperCase()}
            </span>
          </div>
        </div>

        {error && (
          <div className="ui-alert ui-alert-danger">
            <StatusDot color="red" />
            <span>{error}</span>
          </div>
        )}

        {job?.status === 'awaiting_login' && tab !== 'pw' && (
          <div className="ui-alert ui-alert-warn">
            <StatusDot color="amber" pulse />
            <span>
              Finish signing in normally inside the visible Chrome window if prompted, then click Scan below.
            </span>
          </div>
        )}

        {job?.status === 'paused_captcha' && tab !== 'pw' && (
          <div className="ui-alert ui-alert-warn">
            <StatusDot color="amber" pulse />
            <span>
              A security check appeared. For <strong>pw.live</strong>, use the PW.live (Zen Browser) Bookmarklet or Extension inside your normal logged-in tab.
            </span>
          </div>
        )}

        {tab === 'pw' && (
          <PanelFrame padding="md" className="flex-col gap-3">
            <div className="feedback-callout" style={{ padding: '12px 14px', fontSize: '12.5px', lineHeight: 1.5 }}>
              <strong>Cloudflare blocks automated Playwright browsers on pw.live.</strong> Sync directly from your normal logged-in Zen Browser tab using the one-click bookmarklet or companion extension.
            </div>

            <div className="flex-col gap-2">
              <div className="font-mono-tech text-bright" style={{ fontSize: '12px', fontWeight: 700 }}>
                1. Permanent Bookmarklet (Recommended)
              </div>
              <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
                <button
                  type="button"
                  className="btn-pop"
                  onClick={() => void handleCopyBookmarklet('PW.live', PW_BOOKMARKLET_URL)}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '7px' }}
                >
                  <Copy size={14} />
                  Copy Bookmarklet URL
                </button>
                <a
                  ref={(el) => {
                    // React 19 blocks javascript: URLs in the href prop, so set it on the DOM node directly.
                    if (el) el.setAttribute('href', PW_BOOKMARKLET_URL);
                  }}
                  className="btn-rect hit-expand"
                  onClick={(e) => {
                    e.preventDefault();
                    void handleCopyBookmarklet('PW.live', PW_BOOKMARKLET_URL);
                  }}
                  draggable
                  title="Drag this link to your bookmarks toolbar"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', textDecoration: 'none' }}
                >
                  <Bookmark size={12} />
                  GCC Sync · PW.live (drag to bar)
                </a>
              </div>
              <span className="text-muted" style={{ fontSize: '11.5px' }}>
                Drag the button above to your bookmarks toolbar, open any <strong>pw.live</strong> subject/chapter page, and click it once to send a non-destructive diff preview to localhost.
              </span>
            </div>

            <div
              className="flex-col gap-2"
              style={{ paddingTop: '12px', borderTop: '1px solid var(--border-subtle)' }}
            >
              <div className="font-mono-tech text-bright" style={{ fontSize: '12px', fontWeight: 700 }}>
                2. Zen Temporary Add-on (Companion Extension)
              </div>
              <ol
                className="font-mono-tech text-muted"
                style={{ margin: 0, paddingLeft: '18px', fontSize: '11.5px', lineHeight: 1.7 }}
              >
                <li>Open <strong>about:debugging</strong> in Zen Browser and click <strong>This Zen / This Firefox</strong>.</li>
                <li>Click <strong>Load Temporary Add-on…</strong> and select <strong>extension/manifest.json</strong>.</li>
                <li>Open your logged-in <strong>pw.live</strong> chapter list and trigger Sync from the toolbar popup.</li>
              </ol>
            </div>

            <div
              className="flex-between flex-wrap gap-2"
              style={{ paddingTop: '12px', borderTop: '1px solid var(--border-subtle)' }}
            >
              <span className="text-muted" style={{ fontSize: '11.5px' }}>
                Prefer manual import or clipboard fallback?
              </span>
              <button
                type="button"
                className="btn-rect hit-expand"
                onClick={() => {
                  if (onOpenSyncModal) onOpenSyncModal();
                  else onClose();
                }}
                style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
              >
                <FileText size={12} />
                Open Paste / CSV / JSON
              </button>
            </div>
          </PanelFrame>
        )}

        {tab === 'gategrind' && (
          <PanelFrame padding="md" className="flex-col gap-3">
            <div className="feedback-callout" style={{ padding: '12px 14px', fontSize: '12.5px', lineHeight: 1.5 }}>
              <strong>Authenticated API sync from your logged-in GATE Grind tab.</strong> Automated
              Chrome scans are disabled for GATE Grind. The bookmarklet or companion extension calls the
              site&apos;s own API using the session already in that tab and sends only normalized
              progress to localhost — your token never leaves the site&apos;s localStorage.
            </div>

            <div className="flex-col gap-2">
              <div className="font-mono-tech text-bright" style={{ fontSize: '12px', fontWeight: 700 }}>
                1. Permanent Bookmarklet (Recommended)
              </div>
              <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
                <button
                  type="button"
                  className="btn-pop"
                  onClick={() =>
                    void handleCopyBookmarklet('GATE Grind', GATEGRIND_BOOKMARKLET_URL)
                  }
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '7px' }}
                >
                  <Copy size={14} />
                  Copy Bookmarklet URL
                </button>
                <a
                  ref={(el) => {
                    // React 19 blocks javascript: URLs in the href prop, so set it on the DOM node directly.
                    if (el) el.setAttribute('href', GATEGRIND_BOOKMARKLET_URL);
                  }}
                  className="btn-rect hit-expand"
                  onClick={(e) => {
                    e.preventDefault();
                    void handleCopyBookmarklet('GATE Grind', GATEGRIND_BOOKMARKLET_URL);
                  }}
                  draggable
                  title="Drag this link to your bookmarks toolbar"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', textDecoration: 'none' }}
                >
                  <Bookmark size={12} />
                  GCC Sync · GATE Grind (drag to bar)
                </a>
              </div>
              <span className="text-muted" style={{ fontSize: '11.5px' }}>
                Drag the button above to your bookmarks toolbar, open{' '}
                <strong>thegategrind.online</strong> while signed in, and click it once. It reads
                syllabus totals, unique PYQs, aptitude, saved lists &amp; test history via the site
                API, then opens a preview in GATE Command Center.
              </span>
            </div>

            <div
              className="flex-col gap-2"
              style={{ paddingTop: '12px', borderTop: '1px solid var(--border-subtle)' }}
            >
              <div className="font-mono-tech text-bright" style={{ fontSize: '12px', fontWeight: 700 }}>
                2. Zen Temporary Add-on (Companion Extension)
              </div>
              <ol
                className="font-mono-tech text-muted"
                style={{ margin: 0, paddingLeft: '18px', fontSize: '11.5px', lineHeight: 1.7 }}
              >
                <li>Open <strong>about:debugging</strong> in Zen Browser and click <strong>This Zen / This Firefox</strong>.</li>
                <li>Click <strong>Load Temporary Add-on…</strong> and select <strong>extension/manifest.json</strong>.</li>
                <li>Open your logged-in <strong>thegategrind.online</strong> tab and trigger Sync from the toolbar popup.</li>
              </ol>
            </div>

            <div
              className="flex-between flex-wrap gap-2"
              style={{ paddingTop: '12px', borderTop: '1px solid var(--border-subtle)' }}
            >
              <span className="text-muted" style={{ fontSize: '11.5px' }}>
                Prefer manual import or clipboard fallback?
              </span>
              <button
                type="button"
                className="btn-rect hit-expand"
                onClick={() => {
                  if (onOpenSyncModal) onOpenSyncModal();
                  else onClose();
                }}
                style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
              >
                <FileText size={12} />
                Open Paste / CSV / JSON
              </button>
            </div>
          </PanelFrame>
        )}

        {tab === 'khazana' && (
          <PanelFrame padding="md" className="flex-col gap-3">
            <p className="text-muted" style={{ fontSize: '12px', margin: 0 }}>
              Open your target sir&apos;s course inside <strong>Khazana</strong> in the Chrome sync window (or paste its URL below), then pin it to a subject. Future batch scans will automatically skip pinned subjects so faculties never collide.
            </p>
            <div className="grid-2">
              <FieldSelect
                label="Canonical Subject"
                value={selectedSubjectId}
                onChange={(e) => setSelectedSubjectId(e.target.value)}
                options={
                  subjects.length > 0
                    ? subjects.map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` }))
                    : [{ value: '', label: 'Create or sync a subject first' }]
                }
              />
              <FieldSelect
                label="Source Type"
                value={sourceKind}
                onChange={(e) => setSourceKind(e.target.value as SourceKind)}
                options={[
                  { value: 'khazana', label: 'Khazana Faculty Playlist' },
                  { value: 'batch', label: 'Main Batch Subject Page' },
                ]}
              />
            </div>

            <div className="grid-2">
              <FieldInput
                label="Faculty Name Label"
                placeholder="e.g. Khaleel Sir / Pankaj Sir"
                value={facultyName}
                onChange={(e) => setFacultyName(e.target.value)}
              />
              <FieldSelect
                label="If Switching From Another Teacher"
                value={switchMode}
                onChange={(e) => setSwitchMode(e.target.value as SourceSwitchMode)}
                options={[
                  { value: 'merge_keep_progress', label: 'Merge (Keep Progress)' },
                  { value: 'switch_archive_old', label: 'Switch Faculty (Archive Old Uncompleted)' },
                  { value: 'supplementary', label: 'Add as Supplementary (Keep Both Tagged)' },
                ]}
              />
            </div>

            <FieldInput
              label="Optional Exact Course URL (leave blank to pin currently open Chrome tab)"
              placeholder="https://www.pw.live/study/batches/..."
              value={manualUrl}
              onChange={(e) => setManualUrl(e.target.value)}
            />

            <div className="flex-row gap-2 flex-wrap">
              <ActionButton
                size="sm"
                status="cobalt"
                disabled={busy || isScanning}
                onClick={() => void handleLaunch('pw')}
              >
                <ExternalLink size={13} />
                Open PW / Khazana in Chrome
              </ActionButton>
              <ActionButton
                size="sm"
                disabled={busy || isScanning || !selectedSubjectId}
                onClick={() => void handlePinSource(false)}
              >
                <Bookmark size={13} />
                Pin Source Only
              </ActionButton>
              <ActionButton
                variant="primary"
                size="sm"
                status="olive"
                disabled={busy || isScanning || !selectedSubjectId}
                onClick={() => void handlePinSource(true)}
              >
                <Play size={13} />
                Pin &amp; Scan Now
              </ActionButton>
            </div>
          </PanelFrame>
        )}

        {/* Telemetry Readout & Logs */}
        {tab !== 'pw' && (
          <PanelFrame padding="md" className="flex-col gap-2">
            <div className="flex-between flex-wrap gap-2">
              <span className="font-mono-tech text-dim" style={{ fontSize: '10px', fontWeight: 700 }}>
                LIVE TELEMETRY {job?.currentSubject ? `· ${job.currentSubject}` : ''}
              </span>
              <div className="flex-row gap-2 font-mono-tech" style={{ fontSize: '11px' }}>
                <span className="badge badge-neutral">SUBJ: {job?.subjectsFound ?? 0}</span>
                <span className="badge badge-neutral">CH: {job?.chaptersFound ?? 0}</span>
                <span className="badge badge-cobalt">LEC: {job?.lecturesFound ?? 0}</span>
                <span className="badge badge-amber">DPP: {job?.dppsFound ?? 0}</span>
              </div>
            </div>

            <div
              className="font-mono-tech"
              style={{
                maxHeight: '150px',
                overflowY: 'auto',
                fontSize: '11px',
                lineHeight: 1.55,
                padding: '6px 2px',
              }}
            >
              {(!job || job.logs.length === 0) ? (
                <div className="text-dim">Awaiting scan command...</div>
              ) : (
                job.logs.map((entry, idx) => (
                  <div
                    key={`${entry.at}-${idx}`}
                    className={
                      entry.level === 'error'
                        ? 'text-red'
                        : entry.level === 'warn'
                          ? 'text-amber'
                          : entry.level === 'success'
                            ? 'text-olive'
                            : 'text-muted'
                    }
                  >
                    [{entry.at.slice(11, 19)}] {entry.message}
                  </div>
                ))
              )}
            </div>
          </PanelFrame>
        )}
      </div>
    </Modal>
  );
};
