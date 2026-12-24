import { randomUUID } from 'node:crypto';
import type {
  AppDatabase,
  GateGrindTestAttempt,
  MistakeBucket,
  MistakeEntry,
  MockPostMortem,
  PostMortemItem,
} from '../types.js';

export const MISTAKE_BUCKET_LABELS: Record<MistakeBucket, string> = {
  F: 'Formula',
  C: 'Concept',
  S: 'Silly',
  T: 'Time-Trap',
};

function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function testKeyForAttempt(test: GateGrindTestAttempt): string {
  return (
    test.attemptId ||
    [test.kind, test.title, test.dateHint ?? '', test.score ?? '', test.maxScore ?? ''].join('|')
  );
}

/**
 * Idempotently queues synced GateGrind tests into `db.mockPostMortems`.
 * Pre-populates Wrong/Unattempted items whenever optional `questionDetails` were synced.
 */
export function syncPostMortemsFromSnapshot(db: AppDatabase): {
  created: number;
  enriched: number;
  postMortems: MockPostMortem[];
} {
  if (!Array.isArray(db.mockPostMortems)) db.mockPostMortems = [];
  const tests = db.gateGrindSnapshot?.tests ?? [];
  const byKey = new Map(db.mockPostMortems.map((pm) => [pm.testKey, pm]));
  let created = 0;
  let enriched = 0;
  const nowIso = new Date().toISOString();

  for (const test of tests) {
    if (test.status && test.status !== 'completed') continue;
    const key = testKeyForAttempt(test);
    let pm = byKey.get(key);
    if (!pm) {
      pm = {
        id: `pm-${randomUUID().slice(0, 8)}`,
        testKey: key,
        testTitle: test.title,
        kind: test.kind,
        subjectId: test.subjectId,
        subjectName: test.subjectName,
        dateHint: test.dateHint,
        score: test.score,
        maxScore: test.maxScore,
        status: 'pending',
        items: [],
        updatedAt: nowIso,
      };
      db.mockPostMortems.push(pm);
      byKey.set(key, pm);
      created += 1;
    }

    if (Array.isArray(test.questionDetails) && test.questionDetails.length > 0 && pm.items.length === 0) {
      const autoItems: PostMortemItem[] = [];
      for (const q of test.questionDetails) {
        if (q.status === 'wrong') {
          autoItems.push({
            id: `pmi-${randomUUID().slice(0, 8)}`,
            bucket: 'wrong',
            questionRef: q.questionRef,
            topic: q.topic,
            marksLost: q.marks,
          });
        } else if (q.status === 'unattempted') {
          autoItems.push({
            id: `pmi-${randomUUID().slice(0, 8)}`,
            bucket: 'unattempted',
            questionRef: q.questionRef,
            topic: q.topic,
            marksLost: q.marks,
          });
        } else if (q.status === 'correct' && (q.timeSeconds ?? 0) >= 240) {
          autoItems.push({
            id: `pmi-${randomUUID().slice(0, 8)}`,
            bucket: 'lucky_slow',
            questionRef: q.questionRef,
            topic: q.topic,
            note: `Slow correct (${Math.round((q.timeSeconds ?? 0) / 60)}m)`,
          });
        }
      }
      if (autoItems.length > 0) {
        pm.items = autoItems;
        pm.status = 'in_progress';
        pm.updatedAt = nowIso;
        enriched += 1;
      }
    }
  }

  db.mockPostMortems.sort((a, b) => (b.dateHint ?? '').localeCompare(a.dateHint ?? ''));
  return { created, enriched, postMortems: db.mockPostMortems };
}

export interface CalibrationRow {
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  avgConfidenceScore: number; // 30=low, 60=medium, 90=high
  confidenceLabel: string;
  accuracyPct: number;
  gap: number; // confidence - accuracy (+ = overconfident, - = underconfident)
  status: 'overconfident' | 'underconfident' | 'calibrated' | 'insufficient';
  revisionCount: number;
  pyqSolved: number;
}

export function computeCalibrationInsights(db: AppDatabase): CalibrationRow[] {
  const rows: CalibrationRow[] = [];
  for (const subj of db.subjects) {
    const subjRevs = db.revisions.filter((r) => r.subjectId === subj.id);
    const confValues = subjRevs.map((r) =>
      r.confidence === 'high' ? 90 : r.confidence === 'medium' ? 60 : 30,
    );
    const avgConf =
      confValues.length > 0
        ? Math.round(confValues.reduce((a, b) => a + b, 0) / confValues.length)
        : 0;

    // Derive accuracy from subject pyqAccuracyPct or pyqLogs with correctCount
    let accuracyPct = subj.pyqAccuracyPct;
    if (accuracyPct === undefined) {
      let total = 0;
      let correct = 0;
      for (const l of subj.pyqLogs) {
        if (typeof l.correctCount === 'number' && l.count > 0) {
          total += l.count;
          correct += l.correctCount;
        }
      }
      if (total > 0) accuracyPct = Math.round((correct / total) * 100);
    }

    if (subjRevs.length === 0 || accuracyPct === undefined) {
      rows.push({
        subjectId: subj.id,
        subjectCode: subj.code,
        subjectName: subj.name,
        avgConfidenceScore: avgConf,
        confidenceLabel: avgConf >= 75 ? 'High' : avgConf >= 45 ? 'Medium' : avgConf > 0 ? 'Low' : '—',
        accuracyPct: accuracyPct ?? 0,
        gap: 0,
        status: 'insufficient',
        revisionCount: subjRevs.length,
        pyqSolved: subj.pyqSolved,
      });
      continue;
    }

    const gap = Math.round(avgConf - accuracyPct);
    const status: CalibrationRow['status'] =
      gap >= 15 ? 'overconfident' : gap <= -15 ? 'underconfident' : 'calibrated';
    rows.push({
      subjectId: subj.id,
      subjectCode: subj.code,
      subjectName: subj.name,
      avgConfidenceScore: avgConf,
      confidenceLabel: avgConf >= 75 ? 'High' : avgConf >= 45 ? 'Medium' : 'Low',
      accuracyPct: Math.round(accuracyPct),
      gap,
      status,
      revisionCount: subjRevs.length,
      pyqSolved: subj.pyqSolved,
    });
  }

  return rows.sort((a, b) => {
    const rank = (s: CalibrationRow['status']) =>
      s === 'overconfident' ? 0 : s === 'underconfident' ? 1 : s === 'calibrated' ? 2 : 3;
    return rank(a.status) - rank(b.status) || Math.abs(b.gap) - Math.abs(a.gap);
  });
}

export function buildFinalWarSheetHtml(db: AppDatabase, today: string): string {
  const mistakes: MistakeEntry[] = db.mistakes ?? [];
  const counts: Record<MistakeBucket, number> = { F: 0, C: 0, S: 0, T: 0 };
  for (const m of mistakes) counts[m.bucket] = (counts[m.bucket] || 0) + 1;

  const preMockRules = mistakes.filter((m) => !m.resolved && (m.bucket === 'S' || m.bucket === 'T'));
  const formulaConcept = mistakes.filter((m) => !m.resolved && (m.bucket === 'F' || m.bucket === 'C'));
  const lowConfRevs = db.revisions
    .filter((r) => r.confidence === 'low' || r.lastStepBack)
    .sort((a, b) => a.nextDueDate.localeCompare(b.nextDueDate));
  const calibration = computeCalibrationInsights(db).filter((c) => c.status === 'overconfident');

  const renderMistakeList = (list: MistakeEntry[]) =>
    list.length === 0
      ? '<p class="muted">No unresolved entries yet.</p>'
      : `<table><thead><tr><th>Bucket</th><th>Subject</th><th>Trap / Mistake</th><th>Fix Rule</th></tr></thead><tbody>${list
          .map(
            (m) =>
              `<tr><td><strong>${escapeHtml(m.bucket)} · ${escapeHtml(MISTAKE_BUCKET_LABELS[m.bucket])}</strong></td><td>${escapeHtml(m.subjectCode || '—')}</td><td>${escapeHtml(m.prompt)}</td><td>${escapeHtml(m.fixRule || '—')}</td></tr>`,
          )
          .join('')}</tbody></table>`;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>GATE Final War Sheet — ${escapeHtml(today)}</title>
  <style>
    :root { color-scheme: light; }
    body { font-family: 'JetBrains Mono', ui-monospace, Consolas, monospace; margin: 28px; color: #111; line-height: 1.45; font-size: 12px; }
    header { display: flex; justify-content: space-between; align-items: baseline; border-bottom: 2px solid #111; padding-bottom: 10px; margin-bottom: 18px; }
    h1 { font-size: 20px; margin: 0; }
    h2 { font-size: 13px; text-transform: uppercase; letter-spacing: 0.06em; margin: 22px 0 8px; border-left: 4px solid #21569f; padding-left: 8px; }
    .meta { color: #555; font-size: 11px; }
    .stats { display: flex; gap: 12px; flex-wrap: wrap; margin: 12px 0 18px; }
    .pill { border: 1px solid #333; padding: 5px 10px; font-weight: 700; font-size: 11px; }
    table { width: 100%; border-collapse: collapse; margin-top: 6px; }
    th, td { border: 1px solid #999; padding: 6px 8px; text-align: left; vertical-align: top; }
    th { background: #eef3f9; font-size: 10.5px; text-transform: uppercase; }
    .muted { color: #666; font-style: italic; }
    .print-btn { border: 1px solid #111; background: #ffe066; padding: 6px 12px; font: inherit; font-weight: 700; cursor: pointer; }
    @media print { .print-btn { display: none; } body { margin: 12mm; } }
  </style>
</head>
<body>
  <header>
    <div>
      <h1>GATE EXAM-WEEK FINAL WAR SHEET</h1>
      <div class="meta">Generated ${escapeHtml(today)} · Exam target: ${escapeHtml(db.settings.examDate)}</div>
    </div>
    <button class="print-btn" onclick="window.print()">Print / Save PDF</button>
  </header>

  <div class="stats">
    <span class="pill">F · Formula: ${counts.F}</span>
    <span class="pill">C · Concept: ${counts.C}</span>
    <span class="pill">S · Silly: ${counts.S}</span>
    <span class="pill">T · Time-Trap: ${counts.T}</span>
    <span class="pill">Low-Conf Chapters: ${lowConfRevs.length}</span>
    <span class="pill">Overconfident Subjects: ${calibration.length}</span>
  </div>

  <h2>1. Pre-Mock 10-Minute Checklist (Silly + Time Traps)</h2>
  ${renderMistakeList(preMockRules)}

  <h2>2. Volatile Formulas &amp; Concept Gaps (F + C)</h2>
  ${renderMistakeList(formulaConcept)}

  <h2>3. Low-Confidence &amp; Step-Back Repair Chapters</h2>
  ${
    lowConfRevs.length === 0
      ? '<p class="muted">Zero low-confidence chapters right now.</p>'
      : `<table><thead><tr><th>Subject</th><th>Chapter</th><th>Next Due</th><th>Repair Method</th></tr></thead><tbody>${lowConfRevs
          .map(
            (r) =>
              `<tr><td>${escapeHtml(r.subjectName)}</td><td>${escapeHtml(r.chapterTitle)}</td><td>${escapeHtml(r.nextDueDate)}</td><td>${escapeHtml(r.actionMethod)}</td></tr>`,
          )
          .join('')}</tbody></table>`
  }

  <h2>4. Calibration Alerts (Illusion of Competence)</h2>
  ${
    calibration.length === 0
      ? '<p class="muted">No overconfident calibration gaps detected yet.</p>'
      : `<table><thead><tr><th>Subject</th><th>Confidence</th><th>Accuracy</th><th>Gap</th></tr></thead><tbody>${calibration
          .map(
            (c) =>
              `<tr><td>${escapeHtml(c.subjectCode)} · ${escapeHtml(c.subjectName)}</td><td>${c.avgConfidenceScore}%</td><td>${c.accuracyPct}%</td><td>+${c.gap}%</td></tr>`,
          )
          .join('')}</tbody></table>`
  }
</body>
</html>`;
}
