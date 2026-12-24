import React, { useMemo, useState } from 'react';
import type {
  GateGrindSyncPayload,
  ParsedTextResult,
  PwSyncPayload,
  SourceSwitchMode,
  Subject,
  SyncApplyResult,
  SyncPreviewResult,
} from '@shared/types';
import { api } from '@/utils/api';
import {
  FieldInput,
  FieldSelect,
  PanelFrame,
  StatusDot,
  ActionButton,
  Modal,
} from './ui';
import { FileCode2, FileText, GitCompare, Upload } from 'lucide-react';

export interface SyncDiffModalProps {
  open: boolean;
  onClose: () => void;
  subjects: Subject[];
  initialPreview?: SyncPreviewResult | null;
  initialTab?: 'preview' | 'paste' | 'json';
  onApplied: (result: SyncApplyResult) => void;
  onNotify: (message: string, tone?: 'olive' | 'amber' | 'cobalt' | 'red') => void;
}

const SAMPLE_PASTE = `Operating Systems
1. Process Scheduling - 1h 35m
2. CPU Scheduling Numericals - 95m
3. Deadlocks & Banker's Algorithm - 01:22:00
DPP #4 Deadlocks - 40m - 12 questions`;

export const SyncDiffModal: React.FC<SyncDiffModalProps> = ({
  open,
  onClose,
  subjects,
  initialPreview = null,
  initialTab = 'paste',
  onApplied,
  onNotify,
}) => {
  const [tab, setTab] = useState<'preview' | 'paste' | 'json'>(
    initialPreview ? 'preview' : initialTab
  );
  const [preview, setPreview] = useState<SyncPreviewResult | null>(initialPreview);
  const [aliasOverrides, setAliasOverrides] = useState<Record<string, string>>({});
  const [saveAliasRules, setSaveAliasRules] = useState(true);
  const [switchMode, setSwitchMode] = useState<SourceSwitchMode>('merge_keep_progress');
  const [overwritePyqSolved, setOverwritePyqSolved] = useState(false);

  const [pasteText, setPasteText] = useState('');
  const [defaultSubjectName, setDefaultSubjectName] = useState('');
  const [defaultChapterTitle, setDefaultChapterTitle] = useState('');
  const [parsed, setParsed] = useState<ParsedTextResult | null>(null);

  const [jsonKind, setJsonKind] = useState<'pw' | 'gategrind'>('pw');
  const [jsonText, setJsonText] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Sync incoming external preview when modal opens
  React.useEffect(() => {
    if (open) {
      if (initialPreview) {
        setPreview(initialPreview);
        setTab('preview');
      } else {
        setTab(initialTab);
      }
      setOverwritePyqSolved(false);
      setError(null);
    }
  }, [open, initialPreview, initialTab]);

  const subjectOptions = useMemo(() => {
    return [
      { value: '__create__', label: '+ Create New Subject' },
      ...subjects.map((s) => ({
        value: s.id,
        label: `${s.code} · ${s.name}`,
      })),
    ];
  }, [subjects]);

  const runPreview = async (
    kind: 'pw' | 'gategrind',
    payload: PwSyncPayload | GateGrindSyncPayload,
    overrides: Record<string, string> = aliasOverrides
  ) => {
    setBusy(true);
    setError(null);
    try {
      const endpoint = kind === 'pw' ? '/sync/preview/pw' : '/sync/preview/gategrind';
      const result = await api.post<SyncPreviewResult>(endpoint, {
        ...payload,
        aliasOverrides: overrides,
      });
      setPreview(result);
      setTab('preview');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to build sync preview.');
    } finally {
      setBusy(false);
    }
  };

  const handleParseText = async () => {
    if (!pasteText.trim()) {
      setError('Paste lecture notes, a chapter table, or CSV rows first.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await api.post<ParsedTextResult>('/sync/parse-text', {
        text: pasteText,
        defaultSubjectName: defaultSubjectName.trim() || undefined,
        defaultChapterTitle: defaultChapterTitle.trim() || undefined,
      });
      setParsed(result);
      if (result.detectedKind === 'gategrind' && result.gateGrindPayload.subjects.length > 0) {
        await runPreview('gategrind', result.gateGrindPayload, {});
      } else if (result.pwPayload.subjects.length > 0) {
        await runPreview('pw', result.pwPayload, {});
      } else {
        setError('Could not detect any lectures, DPPs, or PYQ counts in pasted text.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to parse pasted text.');
    } finally {
      setBusy(false);
    }
  };

  const handlePreviewJson = async () => {
    if (!jsonText.trim()) {
      setError('Paste JSON exported from the Zen extension or bookmarklet.');
      return;
    }
    setError(null);
    try {
      const raw = JSON.parse(jsonText) as Record<string, unknown>;
      if (!Array.isArray(raw.subjects)) {
        setError('JSON must contain a top-level "subjects" array.');
        return;
      }
      const detectedKind: 'pw' | 'gategrind' =
        raw.source === 'thegategrind.online' ||
        (raw.subjects[0] &&
          typeof raw.subjects[0] === 'object' &&
          'pyqSolved' in (raw.subjects[0] as Record<string, unknown>))
          ? 'gategrind'
          : jsonKind;
      setJsonKind(detectedKind);
      await runPreview(
        detectedKind,
        raw as unknown as PwSyncPayload | GateGrindSyncPayload,
        {}
      );
    } catch {
      setError('Invalid JSON syntax. Verify you copied the complete payload.');
    }
  };

  const handleApply = async () => {
    if (!preview) return;
    setBusy(true);
    setError(null);
    try {
      const endpoint =
        preview.kind === 'pw' ? '/sync/apply/pw' : '/sync/apply/gategrind';
      const payloadFromParsed =
        parsed && preview.kind === 'pw'
          ? parsed.pwPayload
          : parsed && preview.kind === 'gategrind'
            ? parsed.gateGrindPayload
            : undefined;
      const result = await api.post<SyncApplyResult>(endpoint, {
        previewId: preview.previewId,
        payload: payloadFromParsed,
        aliasOverrides,
        saveAliasRules,
        switchMode,
        ...(preview.kind === 'gategrind' ? { overwritePyqSolved } : {}),
      });
      onApplied(result);
      onNotify(
        `Applied ${preview.kind.toUpperCase()} sync: +${result.counts.added} added, ~${result.counts.updated} updated, =${result.counts.kept} kept.`,
        'olive'
      );
      setPreview(null);
      setParsed(null);
      setAliasOverrides({});
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to apply sync diff.');
    } finally {
      setBusy(false);
    }
  };

  const statusBadgeClass = (status: 'added' | 'updated' | 'kept') => {
    if (status === 'added') return 'badge badge-olive';
    if (status === 'updated') return 'badge badge-amber';
    return 'badge badge-neutral';
  };

  const statusPrefix = (status: 'added' | 'updated' | 'kept') => {
    if (status === 'added') return '+ Added';
    if (status === 'updated') return '~ Updated';
    return '= Kept';
  };

  const gateGrindStats = useMemo(() => {
    if (!preview || preview.kind !== 'gategrind') return null;
    let aptitude = 0;
    let lists = 0;
    let tests = 0;
    let accuracy = 0;
    let checkpoints = 0;
    for (const item of preview.items) {
      const k = String(item.kind);
      const text = `${item.path} ${item.summary}`.toLowerCase();
      if (k === 'aptitude' || text.includes('aptitude')) aptitude++;
      if (k === 'list' || text.includes('saved list')) lists++;
      if (k === 'mock' || /\b(?:mock|test)\b/i.test(text)) tests++;
      if (text.includes('accuracy') || /\bacc\s*\d/i.test(text)) accuracy++;
      if (text.includes('checkpoint')) checkpoints++;
    }
    return { aptitude, lists, tests, accuracy, checkpoints };
  }, [preview]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      code="NON-DESTRUCTIVE DIFF"
      title="Sync Preview & Smart Import"
      status={preview ? 'amber' : 'cobalt'}
      width="xl"
      footer={
        <div className="flex-between" style={{ width: '100%', flexWrap: 'wrap' }}>
          <span className="font-mono-tech text-dim" style={{ fontSize: '10px' }}>
            PRESERVES COMPLETED TICKS, ACTUAL MINUTES, CONFIDENCE & NOTES
          </span>
          <div className="flex-row gap-2">
            <ActionButton variant="ghost" size="sm" onClick={onClose}>
              Cancel
            </ActionButton>
            {tab === 'preview' && preview && (
              <ActionButton
                variant="primary"
                size="sm"
                status="olive"
                disabled={busy}
                onClick={() => void handleApply()}
              >
                {busy ? 'Applying...' : 'Apply Diff Safely'}
              </ActionButton>
            )}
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
              aria-selected={tab === 'preview'}
              className={`ui-tab ${tab === 'preview' ? 'active' : ''}`}
              onClick={() => setTab('preview')}
            >
              <span className="flex-row gap-1">
                <GitCompare size={13} />
                Diff Preview
                {preview ? ` (${preview.counts.added + preview.counts.updated + preview.counts.kept})` : ''}
              </span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'paste'}
              className={`ui-tab ${tab === 'paste' ? 'active' : ''}`}
              onClick={() => setTab('paste')}
            >
              <span className="flex-row gap-1">
                <FileText size={13} />
                Paste Text / CSV
              </span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'json'}
              className={`ui-tab ${tab === 'json' ? 'active' : ''}`}
              onClick={() => setTab('json')}
            >
              <span className="flex-row gap-1">
                <FileCode2 size={13} />
                Paste JSON
              </span>
            </button>
          </div>

          {preview && (
            <div className="flex-row gap-2">
              <span className="badge badge-olive">+{preview.counts.added} Added</span>
              <span className="badge badge-amber">~{preview.counts.updated} Updated</span>
              <span className="badge badge-neutral">={preview.counts.kept} Kept</span>
            </div>
          )}
        </div>

        {error && (
          <div className="ui-alert ui-alert-danger">
            <StatusDot color="red" />
            <span>{error}</span>
          </div>
        )}

        {tab === 'paste' && (
          <PanelFrame padding="md" className="flex-col gap-3">
            <div className="grid-2">
              <FieldInput
                label="Default Subject (optional)"
                placeholder="e.g. Operating Systems"
                value={defaultSubjectName}
                onChange={(e) => setDefaultSubjectName(e.target.value)}
              />
              <FieldInput
                label="Default Chapter (optional)"
                placeholder="e.g. Process Management"
                value={defaultChapterTitle}
                onChange={(e) => setDefaultChapterTitle(e.target.value)}
              />
            </div>

            <div className="field-wrap">
              <div className="flex-between">
                <label className="field-label" htmlFor="gcc-smart-paste">
                  Lecture List, Table, CSV, or PYQ Counts
                </label>
                <ActionButton
                  variant="ghost"
                  size="sm"
                  onClick={() => setPasteText(SAMPLE_PASTE)}
                >
                  Insert Example
                </ActionButton>
              </div>
              <textarea
                id="gcc-smart-paste"
                className="field-textarea"
                rows={7}
                placeholder="Paste rows like 'Process Scheduling - 1h 35m', 'DPP #4 - 40m', or 'OS: 42/180 PYQs'..."
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
              />
              <span className="field-hint">
                Detects durations (1h 35m, 95m, 01:35:00), DPPs, and PYQ solved/target ratios automatically.
              </span>
            </div>

            {parsed && parsed.warnings.length > 0 && (
              <div className="ui-alert ui-alert-warn">
                <StatusDot color="amber" />
                <div className="flex-col gap-1">
                  {parsed.warnings.map((w, idx) => (
                    <span key={idx}>{w}</span>
                  ))}
                </div>
              </div>
            )}

            <div className="flex-row gap-2">
              <ActionButton
                variant="primary"
                status="cobalt"
                disabled={busy}
                onClick={() => void handleParseText()}
              >
                <Upload size={13} />
                {busy ? 'Parsing...' : 'Parse & Preview Diff'}
              </ActionButton>
            </div>
          </PanelFrame>
        )}

        {tab === 'json' && (
          <PanelFrame padding="md" className="flex-col gap-3">
            <FieldSelect
              label="Payload Source"
              value={jsonKind}
              onChange={(e) => setJsonKind(e.target.value as 'pw' | 'gategrind')}
              options={[
                { value: 'pw', label: 'Physics Wallah (pw.live)' },
                { value: 'gategrind', label: 'The GATE Grind (thegategrind.online)' },
              ]}
            />
            <div className="field-wrap">
              <label className="field-label" htmlFor="gcc-json-paste">
                JSON Clipboard Fallback Payload
              </label>
              <textarea
                id="gcc-json-paste"
                className="field-textarea"
                rows={8}
                placeholder='{"subjects": [{"name": "Operating Systems", "chapters": [...]}]}'
                value={jsonText}
                onChange={(e) => setJsonText(e.target.value)}
              />
            </div>
            <div className="flex-row gap-2">
              <ActionButton
                variant="primary"
                status="cobalt"
                disabled={busy}
                onClick={() => void handlePreviewJson()}
              >
                <GitCompare size={13} />
                {busy ? 'Checking...' : 'Generate Diff Preview'}
              </ActionButton>
            </div>
          </PanelFrame>
        )}

        {tab === 'preview' && (
          <div className="flex-col gap-3">
            {!preview ? (
              <PanelFrame padding="lg">
                <div className="ui-empty-state">
                  <StatusDot color="off" />
                  <h3 className="ui-empty-title">No active sync preview</h3>
                  <p className="ui-empty-desc">
                    Trigger a sync from the Zen Browser companion extension / bookmarklet, or paste raw text, CSV, or JSON in the adjacent tabs.
                  </p>
                  <div className="flex-row gap-2">
                    <ActionButton size="sm" onClick={() => setTab('paste')}>
                      Paste Text / CSV
                    </ActionButton>
                    <ActionButton size="sm" onClick={() => setTab('json')}>
                      Paste JSON
                    </ActionButton>
                  </div>
                </div>
              </PanelFrame>
            ) : (
              <>
                {preview.kind === 'gategrind' && (
                  <PanelFrame padding="sm" className="flex-col gap-2">
                    {preview.apiMode ? (
                      <div className="flex-between flex-wrap gap-2">
                        <span className="font-mono-tech text-bright" style={{ fontSize: '11.5px' }}>
                          Authenticated API snapshot: authoritative replacement of subjects, aptitude,
                          saved lists &amp; test history. User list pins/pass rules are preserved.
                        </span>
                        <span className="badge badge-olive">API SNAPSHOT</span>
                      </div>
                    ) : (
                      <div className="flex-between flex-wrap gap-2">
                        <label className="flex-row gap-2 font-mono-tech text-bright" style={{ fontSize: '11.5px', cursor: 'pointer' }}>
                          <input
                            type="checkbox"
                            checked={overwritePyqSolved}
                            onChange={(e) => setOverwritePyqSolved(e.target.checked)}
                          />
                          <span>Trust GATE Grind exact PYQ count (allow overwrite)</span>
                        </label>
                        <span className="font-mono-tech text-dim" style={{ fontSize: '10px' }}>
                          Default keeps monotonic max() · legacy payload
                        </span>
                      </div>
                    )}
                    {preview.warnings && preview.warnings.length > 0 && (
                      <div className="ui-alert ui-alert-warn" style={{ fontSize: '11.5px' }}>
                        <span>
                          {preview.warnings.join(' ')}
                        </span>
                      </div>
                    )}
                    {gateGrindStats &&
                      (gateGrindStats.aptitude > 0 ||
                        gateGrindStats.lists > 0 ||
                        gateGrindStats.tests > 0 ||
                        gateGrindStats.accuracy > 0 ||
                        gateGrindStats.checkpoints > 0) && (
                        <div className="flex-row gap-2 flex-wrap tabular-nums">
                          {gateGrindStats.aptitude > 0 && (
                            <span className="badge badge-cobalt">Aptitude: {gateGrindStats.aptitude}</span>
                          )}
                          {gateGrindStats.lists > 0 && (
                            <span className="badge badge-olive">Saved Lists: {gateGrindStats.lists}</span>
                          )}
                          {gateGrindStats.tests > 0 && (
                            <span className="badge badge-amber">Tests: {gateGrindStats.tests}</span>
                          )}
                          {gateGrindStats.accuracy > 0 && (
                            <span className="badge badge-neutral">Accuracy: {gateGrindStats.accuracy}</span>
                          )}
                          {gateGrindStats.checkpoints > 0 && (
                            <span className="badge badge-neutral">Checkpoints: {gateGrindStats.checkpoints}</span>
                          )}
                        </div>
                      )}
                  </PanelFrame>
                )}

                {preview.kind === 'pw' && (
                  <PanelFrame padding="sm" className="flex-between flex-wrap gap-2">
                    <span className="font-mono-tech text-muted" style={{ fontSize: '11px' }}>
                      FACULTY MERGE MODE
                    </span>
                    <div style={{ minWidth: '280px' }}>
                      <FieldSelect
                        value={switchMode}
                        onChange={(e) => setSwitchMode(e.target.value as SourceSwitchMode)}
                        options={[
                          { value: 'merge_keep_progress', label: 'Merge (Keep Completed Progress)' },
                          { value: 'switch_archive_old', label: 'Switch Faculty (Archive Old Uncompleted)' },
                          { value: 'supplementary', label: 'Add as Supplementary (Keep Both Tagged)' },
                        ]}
                      />
                    </div>
                  </PanelFrame>
                )}

                {preview.unmatchedAliases.length > 0 && (
                  <PanelFrame padding="md" className="flex-col gap-2">
                    <div className="flex-between flex-wrap gap-2">
                      <div className="flex-row gap-2">
                        <StatusDot color="amber" pulse />
                        <span className="font-mono-tech text-amber" style={{ fontSize: '11px', fontWeight: 700 }}>
                          UNMATCHED SUBJECT ALIASES ({preview.unmatchedAliases.length})
                        </span>
                      </div>
                      <label className="flex-row gap-2 font-mono-tech text-muted" style={{ fontSize: '11px', cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={saveAliasRules}
                          onChange={(e) => setSaveAliasRules(e.target.checked)}
                        />
                        Save mappings as alias rules
                      </label>
                    </div>

                    <div className="flex-col gap-2">
                      {preview.unmatchedAliases.map((entry) => (
                        <div key={entry.rawName} className="ui-list-item flex-wrap">
                          <div className="flex-1">
                            <div className="ui-list-item-title">{entry.rawName}</div>
                            <div className="ui-list-item-meta">
                              Source: {entry.source.toUpperCase()} · {entry.itemCount} item(s)
                            </div>
                          </div>
                          <div style={{ minWidth: '220px' }}>
                            <FieldSelect
                              value={
                                aliasOverrides[entry.rawName] ??
                                entry.suggestedSubjectId ??
                                '__create__'
                              }
                              onChange={(e) =>
                                setAliasOverrides((prev) => ({
                                  ...prev,
                                  [entry.rawName]: e.target.value,
                                }))
                              }
                              options={subjectOptions}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  </PanelFrame>
                )}

                <PanelFrame padding="sm">
                  <div className="ui-table-wrap">
                    <table className="ui-table">
                      <thead>
                        <tr>
                          <th>Status</th>
                          <th>Type</th>
                          <th>Path</th>
                          <th>Summary</th>
                          <th>Preserved</th>
                        </tr>
                      </thead>
                      <tbody>
                        {preview.items.map((item) => (
                          <tr key={item.id}>
                            <td>
                              <span className={statusBadgeClass(item.status)}>
                                {statusPrefix(item.status)}
                              </span>
                            </td>
                            <td className="font-mono-tech" style={{ fontSize: '11px' }}>
                              {item.kind.toUpperCase()}
                            </td>
                            <td className="font-mono-tech text-bright" style={{ fontSize: '11px' }}>
                              {item.path}
                            </td>
                            <td style={{ fontSize: '12px' }}>{item.summary}</td>
                            <td className="font-mono-tech text-dim" style={{ fontSize: '10px' }}>
                              {item.preservedFields && item.preservedFields.length > 0
                                ? item.preservedFields.join(', ')
                                : '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </PanelFrame>
              </>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
};
