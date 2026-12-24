import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import type { AliasMatchType, AliasRule, AliasSource, AppSettings, DailyCheckIn } from '../types.js';
import {
  computeIntegrityDiagnostics,
  getDatabase,
  getTodayLocal,
  mutateDatabase,
  verifyBackupFile,
  verifyLatestBackup,
} from '../store.js';
import { isSafeRegexPattern, resolveSubjectFromTagsOrTitle } from '../services/aliasMapper.js';
import { normalizeWeights } from '../services/mastery.js';
import { recalculateFutureOnly } from '../services/scheduler.js';
import { normalizeOffset } from '../services/ticktick.js';
import { parseFiniteFloat, parseFiniteInt } from '../services/validation.js';

export const settingsRouter = Router();

settingsRouter.get('/', (_req, res) => {
  const db = getDatabase();
  const today = getTodayLocal(db.settings.timezoneOffset);
  res.json({
    today,
    settings: db.settings,
    aliases: db.aliases,
    meta: db.meta,
  });
});

settingsRouter.patch('/', (req, res) => {
  const body = req.body as Partial<AppSettings>;
  const numericPatch: Partial<AppSettings> = {};
  const intFields: Array<[keyof AppSettings, number, number]> = [
    ['weekdayCapacityMinutes', 60, 720],
    ['weekendCapacityMinutes', 60, 840],
    ['parallelSubjectsCap', 2, 3],
    ['dppDefaultMinutes', 15, 180],
    ['pyqBlockMinutes', 20, 180],
    ['revisionBlockMinutes', 15, 120],
    ['dailyEffortTargetMinutes', 30, 720],
    ['weeklyEffortTargetMinutes', 60, 5040],
    ['flexStreakTargetDays', 1, 7],
    ['flexStreakMinTickTickMinutes', 1, 240],
  ];
  for (const [key, min, max] of intFields) {
    if (body[key] !== undefined) {
      const parsed = parseFiniteInt(body[key], min, max);
      if (parsed === null) {
        res.status(400).json({ error: `${key} must be a valid finite number.` });
        return;
      }
      (numericPatch as Record<string, number>)[key] = parsed;
    }
  }
  if (body.paceEwmaAlpha !== undefined) {
    const parsed = parseFiniteFloat(body.paceEwmaAlpha, 0.05, 0.95);
    if (parsed === null) {
      res.status(400).json({ error: 'paceEwmaAlpha must be a valid finite number.' });
      return;
    }
    numericPatch.paceEwmaAlpha = parsed;
  }
  if (body.srDesiredRetention !== undefined) {
    const parsed = parseFiniteFloat(body.srDesiredRetention, 0.85, 0.94);
    if (parsed === null) {
      res.status(400).json({ error: 'srDesiredRetention must be between 0.85 and 0.94.' });
      return;
    }
    numericPatch.srDesiredRetention = Math.round(parsed * 100) / 100;
  }

  const updated = mutateDatabase((db) => {
    let shouldRecalcFuture = false;

    if (typeof body.examDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.examDate)) {
      db.settings.examDate = body.examDate;
    }
    if (typeof body.timezoneOffset === 'string') {
      db.settings.timezoneOffset = normalizeOffset(body.timezoneOffset);
    }
    const recalcKeys = new Set<keyof AppSettings>([
      'weekdayCapacityMinutes',
      'weekendCapacityMinutes',
      'parallelSubjectsCap',
      'dppDefaultMinutes',
      'pyqBlockMinutes',
      'revisionBlockMinutes',
    ]);
    for (const [key, val] of Object.entries(numericPatch) as Array<[keyof AppSettings, number]>) {
      (db.settings as unknown as Record<string, unknown>)[key] = val;
      if (recalcKeys.has(key)) shouldRecalcFuture = true;
    }
    if (body.masteryWeights) {
      db.settings.masteryWeights = normalizeWeights(body.masteryWeights);
    }
    if (body.themeMode && ['auto', 'light', 'dark'].includes(body.themeMode)) {
      db.settings.themeMode = body.themeMode;
    }
    if (typeof body.autoApplyGateGrindApi === 'boolean') {
      db.settings.autoApplyGateGrindApi = body.autoApplyGateGrindApi;
    }
    if (typeof body.recallRevealEnabled === 'boolean') {
      db.settings.recallRevealEnabled = body.recallRevealEnabled;
    }
    if (Array.isArray(body.plannedRestDays)) {
      db.settings.plannedRestDays = [
        ...new Set(
          body.plannedRestDays.filter(
            (d): d is string => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d),
          ),
        ),
      ].sort();
    }

    if (shouldRecalcFuture) {
      const today = getTodayLocal(db.settings.timezoneOffset);
      recalculateFutureOnly(db, today, 13);
    }

    return db.settings;
  });

  res.json({ settings: updated });
});

settingsRouter.get('/diagnostics', (_req, res) => {
  const report = computeIntegrityDiagnostics(getDatabase());
  res.json(report);
});

settingsRouter.post('/backups/verify', (req, res) => {
  const { filename } = (req.body ?? {}) as { filename?: string };
  const result = filename ? verifyBackupFile(filename) : verifyLatestBackup();
  if (!result) {
    res.status(404).json({ error: 'No backups found to verify.' });
    return;
  }
  res.json({ result });
});

settingsRouter.get('/check-ins', (_req, res) => {
  const db = getDatabase();
  const checkIns = [...(db.dailyCheckIns ?? [])].sort((a, b) => b.date.localeCompare(a.date));
  const paceByDate = new Map(db.meta.paceHistory.map((p) => [p.date, p.dailyFactor]));
  const paired = checkIns
    .map((c) => ({ ...c, paceFactor: paceByDate.get(c.date) }))
    .filter((x): x is DailyCheckIn & { paceFactor: number } => typeof x.paceFactor === 'number');
  const avg = (vals: number[]) =>
    vals.length > 0 ? Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 100) / 100 : null;
  const highEnergyPace = avg(paired.filter((x) => x.energy >= 4).map((x) => x.paceFactor));
  const lowEnergyPace = avg(paired.filter((x) => x.energy <= 2).map((x) => x.paceFactor));
  const highSleepPace = avg(paired.filter((x) => x.sleep >= 4).map((x) => x.paceFactor));
  const lowSleepPace = avg(paired.filter((x) => x.sleep <= 2).map((x) => x.paceFactor));
  res.json({
    checkIns,
    correlation: {
      pairedDays: paired.length,
      highEnergyPace,
      lowEnergyPace,
      highSleepPace,
      lowSleepPace,
    },
  });
});

settingsRouter.post('/check-in', (req, res) => {
  const body = (req.body ?? {}) as Partial<DailyCheckIn>;
  const clamp15 = (v: unknown, fallback = 3) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(1, Math.min(5, Math.round(n)));
  };
  const saved = mutateDatabase((db) => {
    const date =
      typeof body.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.date)
        ? body.date
        : getTodayLocal(db.settings.timezoneOffset);
    if (!Array.isArray(db.dailyCheckIns)) db.dailyCheckIns = [];
    const entry: DailyCheckIn = {
      date,
      sleep: clamp15(body.sleep),
      energy: clamp15(body.energy),
      mood: clamp15(body.mood),
      note: typeof body.note === 'string' ? body.note.trim().slice(0, 200) : undefined,
    };
    const idx = db.dailyCheckIns.findIndex((c) => c.date === date);
    if (idx >= 0) db.dailyCheckIns[idx] = entry;
    else db.dailyCheckIns.push(entry);
    db.dailyCheckIns.sort((a, b) => b.date.localeCompare(a.date));
    return entry;
  });
  res.status(201).json({ checkIn: saved });
});

settingsRouter.get('/aliases', (_req, res) => {
  const db = getDatabase();
  res.json({ aliases: db.aliases });
});

settingsRouter.post('/aliases', (req, res) => {
  const { pattern, matchType, source, subjectId } = req.body as {
    pattern?: string;
    matchType?: AliasMatchType;
    source?: AliasSource;
    subjectId?: string;
  };
  if (!pattern || !pattern.trim() || !subjectId) {
    res.status(400).json({ error: 'pattern and subjectId are required.' });
    return;
  }
  const safeMatchType =
    matchType && ['exact', 'contains', 'regex'].includes(matchType) ? matchType : 'contains';
  if (safeMatchType === 'regex' && !isSafeRegexPattern(pattern)) {
    res.status(400).json({ error: 'Unsafe or invalid regex pattern (max 120 chars, no nested quantifiers).' });
    return;
  }

  const created = mutateDatabase((db) => {
    const subj = db.subjects.find((s) => s.id === subjectId);
    if (!subj) return null;
    const rule: AliasRule = {
      id: `alias-${randomUUID().slice(0, 8)}`,
      pattern: pattern.trim(),
      matchType: matchType && ['exact', 'contains', 'regex'].includes(matchType) ? matchType : 'contains',
      source: source && ['any', 'pw', 'gategrind', 'ticktick'].includes(source) ? source : 'any',
      subjectId: subj.id,
      createdAt: new Date().toISOString(),
    };
    db.aliases.push(rule);

    // Re-evaluate unassigned cached TickTick sessions immediately
    let rematched = 0;
    for (const s of db.ticktickCache.sessions) {
      if (s.manualAssignment && s.subjectId) continue;
      if (!s.subjectId) {
        const hit = resolveSubjectFromTagsOrTitle(
          s.tags,
          `${s.title} ${s.taskTitle ?? ''}`,
          db.subjects,
          db.aliases,
          'ticktick',
        );
        if (hit) {
          s.subjectId = hit.subject.id;
          s.autoMatchedBy = hit.matchedBy;
          rematched += 1;
        }
      }
    }

    return { alias: rule, aliases: db.aliases, rematchedTickTickSessions: rematched };
  });

  if (!created) {
    res.status(404).json({ error: 'Target subject not found.' });
    return;
  }
  res.status(201).json(created);
});

settingsRouter.patch('/aliases/:id', (req, res) => {
  const body = req.body as Partial<AliasRule>;
  const dbRead = getDatabase();
  const existing = dbRead.aliases.find((a) => a.id === req.params.id);
  if (!existing) {
    res.status(404).json({ error: 'Alias rule not found.' });
    return;
  }

  const nextPattern =
    body.pattern !== undefined && body.pattern.trim() ? body.pattern.trim() : existing.pattern;
  const nextMatchType =
    body.matchType && ['exact', 'contains', 'regex'].includes(body.matchType)
      ? body.matchType
      : existing.matchType;
  if (nextMatchType === 'regex' && !isSafeRegexPattern(nextPattern)) {
    res.status(400).json({ error: 'Unsafe or invalid regex pattern (max 120 chars, no nested quantifiers).' });
    return;
  }

  const updated = mutateDatabase((db) => {
    const rule = db.aliases.find((a) => a.id === req.params.id);
    if (!rule) return null;
    rule.pattern = nextPattern;
    rule.matchType = nextMatchType;
    if (body.source && ['any', 'pw', 'gategrind', 'ticktick'].includes(body.source)) {
      rule.source = body.source;
    }
    if (body.subjectId && db.subjects.some((s) => s.id === body.subjectId)) {
      rule.subjectId = body.subjectId;
    }
    return rule;
  });
  if (!updated) {
    res.status(404).json({ error: 'Alias rule not found.' });
    return;
  }
  res.json({ alias: updated });
});

settingsRouter.delete('/aliases/:id', (req, res) => {
  const deleted = mutateDatabase((db) => {
    const idx = db.aliases.findIndex((a) => a.id === req.params.id);
    if (idx === -1) return false;
    db.aliases.splice(idx, 1);
    return true;
  });
  if (!deleted) {
    res.status(404).json({ error: 'Alias rule not found.' });
    return;
  }
  res.json({ deleted: true });
});
