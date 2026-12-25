import type {
  GateGrindSyncPayload,
  PendingPreviewSummary,
  SyncPreviewResult,
} from '../types.js';

export interface StoredPreviewEntry {
  kind: 'gategrind';
  payload: GateGrindSyncPayload;
  preview: SyncPreviewResult;
  createdAtMs: number;
}

const previewMap = new Map<string, StoredPreviewEntry>();
const PREVIEW_TTL_MS = 60 * 60 * 1000; // 1 hour
const MAX_PENDING_PREVIEWS = 50;

export function prunePendingPreviews(nowMs = Date.now()): void {
  const cutoff = nowMs - PREVIEW_TTL_MS;
  for (const [id, entry] of previewMap.entries()) {
    if (entry.createdAtMs < cutoff) {
      previewMap.delete(id);
    }
  }
  if (previewMap.size > MAX_PENDING_PREVIEWS) {
    const ordered = [...previewMap.entries()].sort((a, b) => a[1].createdAtMs - b[1].createdAtMs);
    for (let i = 0; i < ordered.length - MAX_PENDING_PREVIEWS; i += 1) {
      previewMap.delete(ordered[i][0]);
    }
  }
}

export function storePendingPreview(
  kind: 'gategrind',
  payload: GateGrindSyncPayload,
  preview: SyncPreviewResult,
): PendingPreviewSummary {
  previewMap.set(preview.previewId, {
    kind,
    payload,
    preview,
    createdAtMs: Date.now(),
  });
  prunePendingPreviews();
  return summarizePreview(preview);
}

export function getPendingPreview(previewId: string): StoredPreviewEntry | undefined {
  prunePendingPreviews();
  return previewMap.get(previewId);
}

export function listPendingPreviews(): PendingPreviewSummary[] {
  prunePendingPreviews();
  return [...previewMap.values()]
    .sort((a, b) => b.createdAtMs - a.createdAtMs)
    .map((entry) => summarizePreview(entry.preview));
}

export function deletePendingPreview(previewId: string): boolean {
  return previewMap.delete(previewId);
}

export function clearPendingPreviews(): void {
  previewMap.clear();
}

function summarizePreview(preview: SyncPreviewResult): PendingPreviewSummary {
  const names = new Set<string>();
  for (const item of preview.items) {
    if (item.resolvedSubjectName) names.add(item.resolvedSubjectName);
    else if (item.subjectName) names.add(item.subjectName);
  }
  return {
    previewId: preview.previewId,
    kind: preview.kind,
    createdAt: preview.createdAt,
    counts: { ...preview.counts },
    subjectNames: [...names].slice(0, 12),
  };
}
