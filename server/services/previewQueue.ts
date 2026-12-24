import type {
  GateGrindSyncPayload,
  PendingPreviewSummary,
  PwSyncPayload,
  SyncPreviewResult,
} from '../types.js';

export interface StoredPreviewEntry {
  kind: 'pw' | 'gategrind';
  payload: PwSyncPayload | GateGrindSyncPayload;
  preview: SyncPreviewResult;
  createdAtMs: number;
}

const previewMap = new Map<string, StoredPreviewEntry>();
const PREVIEW_TTL_MS = 60 * 60 * 1000; // 1 hour

export function prunePendingPreviews(nowMs = Date.now()): void {
  const cutoff = nowMs - PREVIEW_TTL_MS;
  for (const [id, entry] of previewMap.entries()) {
    if (entry.createdAtMs < cutoff) {
      previewMap.delete(id);
    }
  }
}

export function storePendingPreview(
  kind: 'pw' | 'gategrind',
  payload: PwSyncPayload | GateGrindSyncPayload,
  preview: SyncPreviewResult,
): PendingPreviewSummary {
  prunePendingPreviews();
  previewMap.set(preview.previewId, {
    kind,
    payload,
    preview,
    createdAtMs: Date.now(),
  });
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
    unmatchedCount: preview.unmatchedAliases.length,
  };
}
