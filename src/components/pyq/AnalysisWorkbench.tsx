import React, { useCallback, useEffect, useState } from 'react';
import type {
  MistakeBucket,
  MistakeEntry,
  MockPostMortem,
  PostMortemBucket,
  Subject,
} from '@shared/types';
import { api } from '@/utils/api';
import { SurfaceCard, PanelFrame, StatusDot, ActionButton, FieldInput, FieldSelect } from '../ui';
import { Check, Printer, RefreshCw, Trash2 } from 'lucide-react';

interface CalibrationRow {
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  avgConfidenceScore: number;
  confidenceLabel: string;
  accuracyPct: number;
  gap: number;
  status: 'overconfident' | 'underconfident' | 'calibrated' | 'insufficient';
  revisionCount: number;
  pyqSolved: number;
}

interface AnalysisPayload {
  mistakes: MistakeEntry[];
  mistakeCounts: Record<MistakeBucket, number>;
  postMortems: MockPostMortem[];
  calibration: CalibrationRow[];
}

const BUCKET_META: Record<MistakeBucket, { label: string; cls: string; dot: 'amber' | 'red' | 'cobalt' | 'olive' }> = {
  F: { label: 'Formula', cls: 'badge badge-cobalt', dot: 'cobalt' },
  C: { label: 'Concept', cls: 'badge badge-red', dot: 'red' },
  S: { label: 'Silly', cls: 'badge badge-amber', dot: 'amber' },
  T: { label: 'Time-Trap', cls: 'badge badge-neutral', dot: 'olive' },
};

export interface AnalysisWorkbenchProps {
  subjects: Subject[];
  syncStamp?: string;
  onRefresh: () => Promise<void>;
  onNotify: (message: string, tone?: 'olive' | 'amber' | 'cobalt' | 'red') => void;
}

export const AnalysisWorkbench: React.FC<AnalysisWorkbenchProps> = ({
  subjects,
  syncStamp,
  onRefresh,
  onNotify,
}) => {
  const [tab, setTab] = useState<'mistakes' | 'postmortems' | 'passes' | 'calibration'>('mistakes');
  const [data, setData] = useState<AnalysisPayload>({
    mistakes: [],
    mistakeCounts: { F: 0, C: 0, S: 0, T: 0 },
    postMortems: [],
    calibration: [],
  });
  const [filterBucket, setFilterBucket] = useState<'ALL' | 'PRE_MOCK' | MistakeBucket>('ALL');
  const [bucket, setBucket] = useState<MistakeBucket>('S');
  const [subjectId, setSubjectId] = useState(subjects[0]?.id ?? '');
  const [prompt, setPrompt] = useState('');
  const [fixRule, setFixRule] = useState('');
  const [busy, setBusy] = useState(false);

  const [pmItemDraft, setPmItemDraft] = useState<Record<string, { ref: string; bucket: PostMortemBucket; mistakeBucket: MistakeBucket; note: string }>>({});
  const [passDrafts, setPassDrafts] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    try {
      const res = await api.get<AnalysisPayload>('/analysis');
      setData(res);
    } catch {
      // ignore offline
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, syncStamp]);

  const handleAddMistake = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prompt.trim()) return;
    setBusy(true);
    try {
      await api.post('/analysis/mistakes', {
        bucket,
        subjectId: subjectId || undefined,
        prompt: prompt.trim(),
        fixRule: fixRule.trim(),
      });
      setPrompt('');
      setFixRule('');
      await load();
      onNotify(`Logged ${bucket} · ${BUCKET_META[bucket].label} entry.`, 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to log mistake.', 'red');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleMistake = async (m: MistakeEntry) => {
    try {
      await api.patch(`/analysis/mistakes/${m.id}`, { resolved: !m.resolved });
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Update failed.', 'red');
    }
  };

  const handleDeleteMistake = async (id: string) => {
    try {
      await api.delete(`/analysis/mistakes/${id}`);
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Delete failed.', 'red');
    }
  };

  const handleSyncPostMortems = async () => {
    setBusy(true);
    try {
      const res = await api.post<{ created: number; enriched: number }>('/analysis/post-mortems/sync');
      await load();
      onNotify(`Synced tests: +${res.created} queued, ${res.enriched} enriched with question details.`, 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Sync failed.', 'red');
    } finally {
      setBusy(false);
    }
  };

  const handleAddPmItem = async (pm: MockPostMortem) => {
    const draft = pmItemDraft[pm.id] ?? { ref: '', bucket: 'wrong', mistakeBucket: 'C', note: '' };
    if (!draft.ref.trim()) return;
    try {
      await api.post(`/analysis/post-mortems/${pm.id}/items`, {
        bucket: draft.bucket,
        questionRef: draft.ref.trim(),
        mistakeBucket: draft.mistakeBucket,
        note: draft.note.trim() || undefined,
        promoteToMistake: true,
      });
      setPmItemDraft((prev) => ({
        ...prev,
        [pm.id]: { ref: '', bucket: 'wrong', mistakeBucket: 'C', note: '' },
      }));
      await load();
      onNotify('Added post-mortem item & promoted to Mistake Notebook.', 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to add item.', 'red');
    }
  };

  const handleUpdatePass = async (subj: Subject, field: 'pass1Done' | 'pass2Done' | 'pass3Done', prevValue: number) => {
    const key = `${subj.id}:${field}`;
    const raw = passDrafts[key];
    if (raw === undefined) return;
    const clear = () =>
      setPassDrafts((prev) => {
        if (!(key in prev)) return prev;
        const next = { ...prev };
        delete next[key];
        return next;
      });
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || raw.trim() === '') {
      clear();
      return;
    }
    const nextVal = Math.max(0, Math.round(parsed));
    if (nextVal === prevValue) {
      clear();
      return;
    }
    try {
      await api.patch(`/analysis/subjects/${subj.id}/pyq-passes`, { [field]: nextVal });
      clear();
      await onRefresh();
      onNotify(`Updated ${subj.code} ${field}.`, 'cobalt');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update pass.', 'red');
    }
  };

  const visibleMistakes = data.mistakes.filter((m) => {
    if (filterBucket === 'ALL') return true;
    if (filterBucket === 'PRE_MOCK') return !m.resolved && (m.bucket === 'S' || m.bucket === 'T');
    return m.bucket === filterBucket;
  });

  const pendingPmCount = data.postMortems.filter((p) => p.status !== 'done').length;

  return (
    <SurfaceCard
      code="MOCK ANALYSIS · MISTAKES · CALIBRATION"
      title="Error Notebook & Post-Mortem Workbench"
      status={pendingPmCount > 0 ? 'amber' : 'olive'}
      headerRight={
        <div className="flex-row gap-2 flex-wrap">
          <a
            href="/api/analysis/war-sheet"
            target="_blank"
            rel="noreferrer"
            className="btn-rect"
            style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '5px' }}
          >
            <Printer size={12} />
            Final War Sheet
          </a>
          <ActionButton size="sm" variant="ghost" disabled={busy} onClick={() => void handleSyncPostMortems()}>
            <RefreshCw size={12} />
            Queue Synced Tests
          </ActionButton>
        </div>
      }
    >
      <div className="ui-tabs" role="tablist" aria-label="Analysis sections" style={{ width: 'fit-content', flexWrap: 'wrap' }}>
        <button type="button" role="tab" aria-selected={tab === 'mistakes'} className={`ui-tab ${tab === 'mistakes' ? 'active' : ''}`} onClick={() => setTab('mistakes')}>
          Mistakes ({data.mistakes.length})
        </button>
        <button type="button" role="tab" aria-selected={tab === 'postmortems'} className={`ui-tab ${tab === 'postmortems' ? 'active' : ''}`} onClick={() => setTab('postmortems')}>
          Post-Mortems ({pendingPmCount} open)
        </button>
        <button type="button" role="tab" aria-selected={tab === 'passes'} className={`ui-tab ${tab === 'passes' ? 'active' : ''}`} onClick={() => setTab('passes')}>
          3-Pass PYQs
        </button>
        <button type="button" role="tab" aria-selected={tab === 'calibration'} className={`ui-tab ${tab === 'calibration' ? 'active' : ''}`} onClick={() => setTab('calibration')}>
          Calibration
        </button>
      </div>

      {tab === 'mistakes' && (
        <PanelFrame padding="md" className="flex-col gap-3">
          <div className="flex-row gap-2 flex-wrap">
            {(['ALL', 'PRE_MOCK', 'F', 'C', 'S', 'T'] as const).map((key) => {
              const label =
                key === 'ALL'
                  ? `All (${data.mistakes.length})`
                  : key === 'PRE_MOCK'
                    ? `Pre-Mock S+T (${data.mistakes.filter((m) => !m.resolved && (m.bucket === 'S' || m.bucket === 'T')).length})`
                    : `${key} · ${BUCKET_META[key].label} (${data.mistakeCounts[key] ?? 0})`;
              return (
                <button
                  key={key}
                  type="button"
                  className={`ui-tab ${filterBucket === key ? 'active' : ''}`}
                  style={{ height: '28px', fontSize: '11px' }}
                  onClick={() => setFilterBucket(key)}
                >
                  {label}
                </button>
              );
            })}
          </div>

          <form onSubmit={(e) => void handleAddMistake(e)} className="grid-2" style={{ gap: '8px' }}>
            <div className="flex-row gap-2">
              <FieldSelect value={bucket} onChange={(e) => setBucket(e.target.value as MistakeBucket)} aria-label="Mistake bucket" style={{ width: '130px' }}>
                <option value="F">F · Formula</option>
                <option value="C">C · Concept</option>
                <option value="S">S · Silly</option>
                <option value="T">T · Time-Trap</option>
              </FieldSelect>
              <FieldSelect value={subjectId} onChange={(e) => setSubjectId(e.target.value)} aria-label="Subject" style={{ flex: 1 }}>
                <option value="">Any Subject</option>
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.code}
                  </option>
                ))}
              </FieldSelect>
            </div>
            <FieldInput
              placeholder="What went wrong? (e.g., forgot unit conversion mA vs A)"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
            />
            <FieldInput
              placeholder="Pre-submit fix rule (e.g., box units before virtual calc)"
              value={fixRule}
              onChange={(e) => setFixRule(e.target.value)}
            />
            <ActionButton type="submit" size="sm" variant="primary" disabled={busy || !prompt.trim()}>
              Log Mistake
            </ActionButton>
          </form>

          {visibleMistakes.length === 0 ? (
            <div className="font-mono-tech text-dim" style={{ fontSize: '12px', padding: '10px 0' }}>
              No mistakes in this view. Log F/C/S/T entries after mocks or DPPs to build your War Sheet.
            </div>
          ) : (
            <div className="flex-col gap-1">
              {visibleMistakes.map((m) => (
                <div key={m.id} className={`ui-list-item ${m.resolved ? 'ui-list-item-done' : ''}`} style={{ padding: '8px 10px' }}>
                  <div className="flex-row gap-2 flex-1" style={{ minWidth: 0, alignItems: 'flex-start' }}>
                    <button
                      type="button"
                      className={`ui-checkbox hit-expand ${m.resolved ? 'ui-checkbox-checked' : ''}`}
                      onClick={() => void handleToggleMistake(m)}
                      aria-label={`Toggle resolved ${m.prompt}`}
                    >
                      {m.resolved ? <Check size={11} /> : null}
                    </button>
                    <div className="flex-1" style={{ minWidth: 0 }}>
                      <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
                        <span className={BUCKET_META[m.bucket].cls} style={{ fontSize: '9.5px', padding: '1px 7px' }}>
                          {m.bucket} · {BUCKET_META[m.bucket].label}
                        </span>
                        {m.subjectCode && <span className="badge badge-neutral" style={{ fontSize: '9.5px', padding: '1px 6px' }}>{m.subjectCode}</span>}
                        <span className="font-mono-tech text-bright" style={{ fontSize: '12px', fontWeight: 600 }}>
                          {m.prompt}
                        </span>
                      </div>
                      {m.fixRule && (
                        <div className="ui-list-item-meta" style={{ marginTop: '2px' }}>
                          Fix: {m.fixRule}
                        </div>
                      )}
                    </div>
                  </div>
                  <ActionButton size="sm" variant="ghost" onClick={() => void handleDeleteMistake(m.id)} aria-label="Delete mistake">
                    <Trash2 size={12} />
                  </ActionButton>
                </div>
              ))}
            </div>
          )}
        </PanelFrame>
      )}

      {tab === 'postmortems' && (
        <PanelFrame padding="md" className="flex-col gap-2">
          {data.postMortems.length === 0 ? (
            <div className="flex-between flex-wrap gap-2">
              <span className="font-mono-tech text-muted" style={{ fontSize: '12px' }}>
                Click &ldquo;Queue Synced Tests&rdquo; to auto-import your attempted GATE Grind tests into the post-mortem workflow.
              </span>
              <ActionButton size="sm" variant="primary" onClick={() => void handleSyncPostMortems()}>
                Queue Synced Tests
              </ActionButton>
            </div>
          ) : (
            data.postMortems.slice(0, 12).map((pm) => {
              const draft = pmItemDraft[pm.id] ?? { ref: '', bucket: 'wrong', mistakeBucket: 'C', note: '' };
              return (
                <div key={pm.id} className="ui-list-item flex-col" style={{ alignItems: 'stretch', gap: '8px' }}>
                  <div className="flex-between flex-wrap gap-2">
                    <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
                      <StatusDot color={pm.status === 'done' ? 'olive' : pm.status === 'in_progress' ? 'amber' : 'red'} />
                      <strong className="font-mono-tech text-bright" style={{ fontSize: '12.5px' }}>{pm.testTitle}</strong>
                      {pm.score !== undefined && (
                        <span className="badge badge-cobalt tabular-nums" style={{ fontSize: '9.5px' }}>
                          {pm.score}{pm.maxScore ? `/${pm.maxScore}` : ''}
                        </span>
                      )}
                      {pm.dateHint && <span className="font-mono-tech text-dim" style={{ fontSize: '10.5px' }}>{pm.dateHint}</span>}
                    </div>
                    <FieldSelect
                      aria-label={`Status for ${pm.testTitle}`}
                      value={pm.status}
                      style={{ width: '130px', height: '28px', fontSize: '11px' }}
                      onChange={async (e) => {
                        try {
                          await api.patch(`/analysis/post-mortems/${pm.id}`, { status: e.target.value });
                          await load();
                        } catch (err) {
                          onNotify(err instanceof Error ? err.message : 'Failed to update status.', 'red');
                        }
                      }}
                    >
                      <option value="pending">Pending</option>
                      <option value="in_progress">In Progress</option>
                      <option value="done">Analyzed</option>
                    </FieldSelect>
                  </div>
                  <div className="flex-row gap-2 flex-wrap">
                    <FieldInput
                      placeholder="Q# (e.g. Q14)"
                      value={draft.ref}
                      style={{ width: '100px', height: '30px', fontSize: '11px' }}
                      onChange={(e) => setPmItemDraft((p) => ({ ...p, [pm.id]: { ...draft, ref: e.target.value } }))}
                    />
                    <FieldSelect
                      value={draft.bucket}
                      style={{ width: '130px', height: '30px', fontSize: '11px' }}
                      onChange={(e) => setPmItemDraft((p) => ({ ...p, [pm.id]: { ...draft, bucket: e.target.value as PostMortemBucket } }))}
                    >
                      <option value="wrong">Wrong</option>
                      <option value="unattempted">Unattempted</option>
                      <option value="lucky_slow">Lucky/Slow</option>
                    </FieldSelect>
                    <FieldSelect
                      value={draft.mistakeBucket}
                      style={{ width: '115px', height: '30px', fontSize: '11px' }}
                      onChange={(e) => setPmItemDraft((p) => ({ ...p, [pm.id]: { ...draft, mistakeBucket: e.target.value as MistakeBucket } }))}
                    >
                      <option value="F">F · Formula</option>
                      <option value="C">C · Concept</option>
                      <option value="S">S · Silly</option>
                      <option value="T">T · Time</option>
                    </FieldSelect>
                    <FieldInput
                      placeholder="Root cause note..."
                      value={draft.note}
                      style={{ flex: 1, minWidth: '140px', height: '30px', fontSize: '11px' }}
                      onChange={(e) => setPmItemDraft((p) => ({ ...p, [pm.id]: { ...draft, note: e.target.value } }))}
                    />
                    <ActionButton size="sm" variant="primary" onClick={() => void handleAddPmItem(pm)}>
                      Add + Log
                    </ActionButton>
                  </div>
                  {pm.items.length > 0 && (
                    <div className="flex-row gap-1 flex-wrap">
                      {pm.items.map((it) => (
                        <span key={it.id} className="badge badge-neutral" style={{ fontSize: '9.5px' }}>
                          {it.bucket.toUpperCase()} · {it.questionRef}{it.mistakeBucket ? ` (${it.mistakeBucket})` : ''}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </PanelFrame>
      )}

      {tab === 'passes' && (
        <PanelFrame padding="md">
          <div className="ui-table-wrap">
            <table className="ui-table">
              <thead>
                <tr>
                  <th>Subject</th>
                  <th>Pass 1 (Learn)</th>
                  <th>Pass 2 (Hard/Re-solve)</th>
                  <th>Pass 3 (Timed)</th>
                  <th>Target</th>
                </tr>
              </thead>
              <tbody>
                {subjects.map((s) => {
                  const p = s.pyqPasses ?? { pass1Done: s.pyqSolved, pass2Done: 0, pass3Done: 0 };
                  return (
                    <tr key={s.id}>
                      <td className="text-bright" style={{ fontWeight: 600 }}>{s.code} · {s.name}</td>
                      <td>
                        <input
                          type="number"
                          className="field-input tabular-nums"
                          style={{ width: '80px', height: '30px', fontSize: '12px' }}
                          value={passDrafts[`${s.id}:pass1Done`] ?? String(p.pass1Done)}
                          onChange={(e) => setPassDrafts((prev) => ({ ...prev, [`${s.id}:pass1Done`]: e.target.value }))}
                          onBlur={() => void handleUpdatePass(s, 'pass1Done', p.pass1Done)}
                        />
                      </td>
                      <td>
                        <input
                          type="number"
                          className="field-input tabular-nums"
                          style={{ width: '80px', height: '30px', fontSize: '12px' }}
                          value={passDrafts[`${s.id}:pass2Done`] ?? String(p.pass2Done)}
                          onChange={(e) => setPassDrafts((prev) => ({ ...prev, [`${s.id}:pass2Done`]: e.target.value }))}
                          onBlur={() => void handleUpdatePass(s, 'pass2Done', p.pass2Done)}
                        />
                      </td>
                      <td>
                        <input
                          type="number"
                          className="field-input tabular-nums"
                          style={{ width: '80px', height: '30px', fontSize: '12px' }}
                          value={passDrafts[`${s.id}:pass3Done`] ?? String(p.pass3Done)}
                          onChange={(e) => setPassDrafts((prev) => ({ ...prev, [`${s.id}:pass3Done`]: e.target.value }))}
                          onBlur={() => void handleUpdatePass(s, 'pass3Done', p.pass3Done)}
                        />
                      </td>
                      <td className="tabular-nums text-muted">{s.pyqTarget}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </PanelFrame>
      )}

      {tab === 'calibration' && (
        <PanelFrame padding="md">
          <div className="ui-table-wrap">
            <table className="ui-table">
              <thead>
                <tr>
                  <th>Subject</th>
                  <th>Confidence</th>
                  <th>Accuracy</th>
                  <th>Gap</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {data.calibration.map((row) => (
                  <tr key={row.subjectId}>
                    <td className="text-bright" style={{ fontWeight: 600 }}>{row.subjectCode} · {row.subjectName}</td>
                    <td className="tabular-nums">{row.revisionCount > 0 ? `${row.confidenceLabel} (${row.avgConfidenceScore}%)` : '—'}</td>
                    <td className="tabular-nums">{row.status !== 'insufficient' ? `${row.accuracyPct}%` : '—'}</td>
                    <td className="tabular-nums">{row.status !== 'insufficient' ? `${row.gap >= 0 ? '+' : ''}${row.gap}%` : '—'}</td>
                    <td>
                      <span
                        className={`badge ${
                          row.status === 'overconfident'
                            ? 'badge-red'
                            : row.status === 'underconfident'
                              ? 'badge-cobalt'
                              : row.status === 'calibrated'
                                ? 'badge-olive'
                                : 'badge-neutral'
                        }`}
                      >
                        {row.status === 'overconfident'
                          ? 'Overconfident'
                          : row.status === 'underconfident'
                            ? 'Underconfident'
                            : row.status === 'calibrated'
                              ? 'Calibrated'
                              : 'Need Rev+PYQ Data'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </PanelFrame>
      )}
    </SurfaceCard>
  );
};
