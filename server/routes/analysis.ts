import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import type { MistakeBucket, MistakeEntry, PostMortemBucket } from '../types.js';
import { getDatabase, getTodayLocal, mutateDatabase } from '../store.js';
import { cleanTrimmedString, parseFiniteInt } from '../services/validation.js';
import {
  buildFinalWarSheetHtml,
  computeCalibrationInsights,
  syncPostMortemsFromSnapshot,
} from '../services/analysis.js';

export const analysisRouter = Router();

const VALID_MISTAKE_BUCKETS = new Set<MistakeBucket>(['F', 'C', 'S', 'T']);
const VALID_PM_BUCKETS = new Set<PostMortemBucket>(['wrong', 'unattempted', 'lucky_slow']);

analysisRouter.get('/', (_req, res) => {
  const db = getDatabase();
  const today = getTodayLocal(db.settings.timezoneOffset);
  const mistakes = db.mistakes ?? [];
  const postMortems = db.mockPostMortems ?? [];
  const calibration = computeCalibrationInsights(db);
  const counts: Record<MistakeBucket, number> = { F: 0, C: 0, S: 0, T: 0 };
  for (const m of mistakes) counts[m.bucket] = (counts[m.bucket] || 0) + 1;
  res.json({
    today,
    mistakes,
    mistakeCounts: counts,
    postMortems,
    calibration,
  });
});

analysisRouter.post('/mistakes', (req, res) => {
  const body = (req.body ?? {}) as Partial<MistakeEntry>;
  if (!body.bucket || !VALID_MISTAKE_BUCKETS.has(body.bucket)) {
    res.status(400).json({ error: "bucket must be 'F', 'C', 'S', or 'T'." });
    return;
  }
  const cleanPrompt = cleanTrimmedString(body.prompt);
  if (!cleanPrompt) {
    res.status(400).json({ error: 'prompt is required.' });
    return;
  }
  const created = mutateDatabase((db) => {
    if (!Array.isArray(db.mistakes)) db.mistakes = [];
    const subj = body.subjectId ? db.subjects.find((s) => s.id === body.subjectId) : undefined;
    const entry: MistakeEntry = {
      id: `mst-${randomUUID().slice(0, 8)}`,
      bucket: body.bucket!,
      subjectId: subj?.id,
      subjectCode: subj?.code,
      chapterId: body.chapterId,
      chapterTitle: cleanTrimmedString(body.chapterTitle),
      testId: body.testId,
      testTitle: cleanTrimmedString(body.testTitle),
      questionRef: cleanTrimmedString(body.questionRef),
      prompt: cleanPrompt,
      fixRule: cleanTrimmedString(body.fixRule) ?? '',
      resolved: Boolean(body.resolved),
      createdAt: new Date().toISOString(),
      reviewedCount: 0,
    };
    db.mistakes.unshift(entry);
    return entry;
  });
  res.status(201).json({ mistake: created });
});

analysisRouter.patch('/mistakes/:id', (req, res) => {
  const body = (req.body ?? {}) as Partial<MistakeEntry> & { markReviewed?: boolean };
  const updated = mutateDatabase((db) => {
    const entry = (db.mistakes ?? []).find((m) => m.id === req.params.id);
    if (!entry) return null;
    if (body.bucket && VALID_MISTAKE_BUCKETS.has(body.bucket)) entry.bucket = body.bucket;
    if (typeof body.prompt === 'string' && body.prompt.trim()) entry.prompt = body.prompt.trim();
    if (typeof body.fixRule === 'string') entry.fixRule = body.fixRule.trim();
    if (typeof body.resolved === 'boolean') entry.resolved = body.resolved;
    if (typeof body.questionRef === 'string') entry.questionRef = body.questionRef.trim();
    if (body.markReviewed) entry.reviewedCount += 1;
    return entry;
  });
  if (!updated) {
    res.status(404).json({ error: 'Mistake entry not found.' });
    return;
  }
  res.json({ mistake: updated });
});

analysisRouter.delete('/mistakes/:id', (req, res) => {
  const deleted = mutateDatabase((db) => {
    if (!Array.isArray(db.mistakes)) return false;
    const idx = db.mistakes.findIndex((m) => m.id === req.params.id);
    if (idx === -1) return false;
    db.mistakes.splice(idx, 1);
    return true;
  });
  if (!deleted) {
    res.status(404).json({ error: 'Mistake entry not found.' });
    return;
  }
  res.json({ deleted: true });
});

analysisRouter.post('/post-mortems/sync', (_req, res) => {
  const result = mutateDatabase((db) => syncPostMortemsFromSnapshot(db));
  res.json(result);
});

analysisRouter.patch('/post-mortems/:id', (req, res) => {
  const body = (req.body ?? {}) as {
    status?: 'pending' | 'in_progress' | 'done';
    analysisMinutes?: number;
    durationMinutes?: number;
    summaryNote?: string;
  };
  const updated = mutateDatabase((db) => {
    const pm = (db.mockPostMortems ?? []).find((p) => p.id === req.params.id);
    if (!pm) return null;
    if (body.status && ['pending', 'in_progress', 'done'].includes(body.status)) {
      pm.status = body.status;
    }
    if (typeof body.analysisMinutes === 'number' && Number.isFinite(body.analysisMinutes)) {
      pm.analysisMinutes = Math.max(0, Math.round(body.analysisMinutes));
    }
    if (typeof body.durationMinutes === 'number' && Number.isFinite(body.durationMinutes)) {
      pm.durationMinutes = Math.max(0, Math.round(body.durationMinutes));
    }
    if (typeof body.summaryNote === 'string') pm.summaryNote = body.summaryNote;
    pm.updatedAt = new Date().toISOString();
    return pm;
  });
  if (!updated) {
    res.status(404).json({ error: 'Post-mortem not found.' });
    return;
  }
  res.json({ postMortem: updated });
});

analysisRouter.post('/post-mortems/:id/items', (req, res) => {
  const body = (req.body ?? {}) as {
    bucket?: PostMortemBucket;
    questionRef?: string;
    topic?: string;
    mistakeBucket?: MistakeBucket;
    note?: string;
    marksLost?: number;
    promoteToMistake?: boolean;
  };
  const cleanQuestionRef = cleanTrimmedString(body.questionRef);
  if (!body.bucket || !VALID_PM_BUCKETS.has(body.bucket) || !cleanQuestionRef) {
    res.status(400).json({ error: 'bucket (wrong|unattempted|lucky_slow) and questionRef are required.' });
    return;
  }
  const result = mutateDatabase((db) => {
    const pm = (db.mockPostMortems ?? []).find((p) => p.id === req.params.id);
    if (!pm) return null;
    const item = {
      id: `pmi-${randomUUID().slice(0, 8)}`,
      bucket: body.bucket!,
      questionRef: cleanQuestionRef,
      topic: cleanTrimmedString(body.topic),
      mistakeBucket:
        body.mistakeBucket && VALID_MISTAKE_BUCKETS.has(body.mistakeBucket)
          ? body.mistakeBucket
          : undefined,
      note: cleanTrimmedString(body.note),
      marksLost:
        typeof body.marksLost === 'number' && Number.isFinite(body.marksLost)
          ? body.marksLost
          : undefined,
    };
    pm.items.push(item);
    if (pm.status === 'pending') pm.status = 'in_progress';
    pm.updatedAt = new Date().toISOString();

    let promotedMistake: MistakeEntry | undefined;
    if (body.promoteToMistake && item.mistakeBucket) {
      if (!Array.isArray(db.mistakes)) db.mistakes = [];
      const subj = pm.subjectId ? db.subjects.find((s) => s.id === pm.subjectId) : undefined;
      promotedMistake = {
        id: `mst-${randomUUID().slice(0, 8)}`,
        bucket: item.mistakeBucket,
        subjectId: pm.subjectId,
        subjectCode: subj?.code,
        testId: pm.testKey,
        testTitle: pm.testTitle,
        questionRef: item.questionRef,
        prompt: item.note || `${pm.testTitle} · ${item.questionRef}${item.topic ? ` (${item.topic})` : ''}`,
        fixRule: '',
        resolved: false,
        createdAt: new Date().toISOString(),
        reviewedCount: 0,
      };
      db.mistakes.unshift(promotedMistake);
    }
    return { postMortem: pm, item, promotedMistake };
  });
  if (!result) {
    res.status(404).json({ error: 'Post-mortem not found.' });
    return;
  }
  res.status(201).json(result);
});

analysisRouter.delete('/post-mortems/:id/items/:itemId', (req, res) => {
  const deleted = mutateDatabase((db) => {
    const pm = (db.mockPostMortems ?? []).find((p) => p.id === req.params.id);
    if (!pm) return false;
    const idx = pm.items.findIndex((i) => i.id === req.params.itemId);
    if (idx === -1) return false;
    pm.items.splice(idx, 1);
    pm.updatedAt = new Date().toISOString();
    return true;
  });
  if (!deleted) {
    res.status(404).json({ error: 'Post-mortem item not found.' });
    return;
  }
  res.json({ deleted: true });
});

analysisRouter.patch('/subjects/:subjectId/pyq-passes', (req, res) => {
  const body = (req.body ?? {}) as {
    pass1Done?: unknown;
    pass2Done?: unknown;
    pass3Done?: unknown;
    pass2Target?: unknown;
    pass3Target?: unknown;
  };
  const parsed: {
    pass1Done?: number;
    pass2Done?: number;
    pass3Done?: number;
    pass2Target?: number;
    pass3Target?: number;
  } = {};
  for (const key of ['pass1Done', 'pass2Done', 'pass3Done', 'pass2Target', 'pass3Target'] as const) {
    if (body[key] === undefined) continue;
    const val = parseFiniteInt(body[key], 0);
    if (val === null) {
      res.status(400).json({ error: `${key} must be a non-negative finite number.` });
      return;
    }
    parsed[key] = val;
  }
  const updated = mutateDatabase((db) => {
    const subj = db.subjects.find((s) => s.id === req.params.subjectId);
    if (!subj) return null;
    const prev = subj.pyqPasses ?? {
      pass1Done: subj.pyqSolved,
      pass2Done: 0,
      pass3Done: 0,
    };
    subj.pyqPasses = {
      pass1Done: parsed.pass1Done ?? prev.pass1Done,
      pass2Done: parsed.pass2Done ?? prev.pass2Done,
      pass3Done: parsed.pass3Done ?? prev.pass3Done,
      pass2Target: parsed.pass2Target !== undefined ? parsed.pass2Target : prev.pass2Target,
      pass3Target: parsed.pass3Target !== undefined ? parsed.pass3Target : prev.pass3Target,
    };
    return subj.pyqPasses;
  });
  if (!updated) {
    res.status(404).json({ error: 'Subject not found.' });
    return;
  }
  res.json({ pyqPasses: updated });
});

analysisRouter.get('/war-sheet', (_req, res) => {
  const db = getDatabase();
  const today = getTodayLocal(db.settings.timezoneOffset);
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(buildFinalWarSheetHtml(db, today));
});
