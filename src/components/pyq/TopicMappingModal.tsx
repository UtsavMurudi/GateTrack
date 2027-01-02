import React, { useEffect, useState } from 'react';
import type { PyqIndexTopic, PyqTopicMapping, Subject } from '@shared/types';
import { api } from '@/utils/api';
import { ActionButton, PanelFrame } from '../ui';
import { X } from 'lucide-react';

interface TopicRow extends PyqIndexTopic {
  mapping: PyqTopicMapping | null;
  resolvedSubjectId?: string;
  resolvedChapterId?: string;
  isAutoUnassigned?: boolean;
}

export interface TopicMappingModalProps {
  open: boolean;
  subjects: Subject[];
  onClose: () => void;
  onSaved: () => Promise<void>;
  onNotify: (message: string, tone?: 'olive' | 'amber' | 'cobalt' | 'red') => void;
}

export const TopicMappingModal: React.FC<TopicMappingModalProps> = ({
  open,
  subjects,
  onClose,
  onSaved,
  onNotify,
}) => {
  const [topics, setTopics] = useState<TopicRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [savingSlugs, setSavingSlugs] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const controller = new AbortController();
    setLoading(true);
    void api
      .get<{ topics: TopicRow[] }>('/pyq/topics', { signal: controller.signal })
      .then((res) => {
        if (cancelled || controller.signal.aborted) return;
        const sorted = [...(res.topics ?? [])].sort((a, b) => {
          const aUn = !(a.mapping?.chapterId || a.resolvedChapterId) ? 0 : 1;
          const bUn = !(b.mapping?.chapterId || b.resolvedChapterId) ? 0 : 1;
          if (aUn !== bUn) return aUn - bUn;
          return b.count - a.count;
        });
        setTopics(sorted);
      })
      .catch((err) => {
        if (cancelled || controller.signal.aborted) return;
        onNotify(err instanceof Error ? err.message : 'Failed loading topics.', 'red');
      })
      .finally(() => {
        if (!cancelled && !controller.signal.aborted) setLoading(false);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [open, onNotify]);

  if (!open) return null;

  const saveMapping = async (
    slug: string,
    patch: { subjectId: string; chapterId?: string; quarantined?: boolean },
  ) => {
    setSavingSlugs((prev) => new Set(prev).add(slug));
    try {
      await api.put(`/pyq/topics/${encodeURIComponent(slug)}`, patch);
      setTopics((prev) =>
        prev.map((t) =>
          t.slug === slug
            ? {
                ...t,
                mapping: {
                  subjectId: patch.subjectId,
                  chapterId: patch.chapterId,
                  quarantined: Boolean(patch.quarantined),
                  updatedAt: new Date().toISOString(),
                },
              }
            : t,
        ),
      );
      await onSaved();
      onNotify('Saved topic mapping.', 'olive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed saving topic mapping.', 'red');
    } finally {
      setSavingSlugs((prev) => {
        if (!prev.has(slug)) return prev;
        const next = new Set(prev);
        next.delete(slug);
        return next;
      });
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="PYQ Topic Mapping"
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(0,0,0,0.72)',
        zIndex: 1100,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '20px',
      }}
      onClick={onClose}
    >
      <div
        className="flex-col gap-3"
        style={{
          background: 'var(--bg-container)',
          border: '1px solid var(--border-strong)',
          borderRadius: 'var(--radius-panel)',
          padding: '20px',
          maxWidth: '900px',
          width: '100%',
          maxHeight: '88vh',
          overflow: 'auto',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex-between gap-2">
          <div>
            <span className="section-label-muted" style={{ fontSize: '11px' }}>
              PDF TOPICS → SUBJECT / CHAPTER
            </span>
            <h2 className="font-mono-tech" style={{ margin: 0, fontSize: '18px' }}>
              Topic Mapping ({topics.length})
            </h2>
          </div>
          <ActionButton size="sm" variant="ghost" onClick={onClose} aria-label="Close topic mapping">
            <X size={14} />
          </ActionButton>
        </div>

        {loading ? (
          <span className="font-mono-tech text-dim" style={{ fontSize: '12px' }}>
            Loading indexed topics…
          </span>
        ) : (
          <PanelFrame padding="sm">
            <div className="ui-table-wrap">
              <table className="ui-table">
                <thead>
                  <tr>
                    <th>PDF Topic</th>
                    <th title="Number of indexed questions under this PDF topic">Qs</th>
                    <th>Subject</th>
                    <th>Chapter</th>
                  </tr>
                </thead>
                <tbody>
                  {topics.map((t) => {
                    const subjId = t.mapping?.subjectId ?? t.resolvedSubjectId ?? subjects[0]?.id ?? '';
                    const chapterId = t.mapping
                      ? (t.mapping.chapterId ?? '')
                      : (t.resolvedChapterId ?? '');
                    const subj = subjects.find((s) => s.id === subjId);
                    return (
                      <tr key={t.slug}>
                        <td>
                          <div className="font-mono-tech" style={{ fontSize: '12px', fontWeight: 700 }}>
                            {t.topicHint}
                          </div>
                          <div className="font-mono-tech text-dim" style={{ fontSize: '11px' }}>
                            {t.subjectHint}
                            {t.isQuarantinedGa && ' · Quarantined GA'}
                            {!t.mapping && t.resolvedSubjectId && ' · Auto-mapped'}
                          </div>
                        </td>
                        <td className="font-mono-tech tabular-nums">{t.count}</td>
                        <td>
                          <select
                            className="field-select"
                            value={subjId}
                            disabled={savingSlugs.has(t.slug)}
                            onChange={(e) =>
                              void saveMapping(t.slug, {
                                subjectId: e.target.value,
                                chapterId: undefined,
                                quarantined: t.mapping?.quarantined ?? Boolean(t.isQuarantinedGa),
                              })
                            }
                          >
                            {subjects.map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.code} · {s.name}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td>
                          <select
                            className="field-select"
                            value={chapterId}
                            disabled={savingSlugs.has(t.slug) || !subj}
                            onChange={(e) =>
                              void saveMapping(t.slug, {
                                subjectId: subjId,
                                chapterId: e.target.value || undefined,
                                quarantined: t.mapping?.quarantined ?? Boolean(t.isQuarantinedGa),
                              })
                            }
                          >
                            <option value="">Unassigned / General</option>
                            {(subj?.chapters ?? []).map((ch) => (
                              <option key={ch.id} value={ch.id}>
                                {ch.title}
                              </option>
                            ))}
                          </select>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </PanelFrame>
        )}
      </div>
    </div>
  );
};
