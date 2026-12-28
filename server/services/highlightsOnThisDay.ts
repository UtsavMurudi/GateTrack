import type { AppDatabase, OnThisDayEcho, OnThisDayResponse } from '../types.js';
import { isoDay } from './dateUtils.js';
import { addDays } from './spacedRepetition.js';
import { collectAllActivityDates, diffDaysIso, inRange } from './highlightsShared.js';

export function buildOnThisDay(
  db: AppDatabase,
  today: string,
): OnThisDayResponse {
  const tzOffset = db.settings.timezoneOffset || '+0530';
  const allDates = [...collectAllActivityDates(db, tzOffset)].sort();
  const earliestActivityDate = allDates[0] ?? null;
  const daysTracked = earliestActivityDate ? Math.max(0, diffDaysIso(today, earliestActivityDate)) : 0;

  const subjMap = new Map(db.subjects.map((s) => [s.id, s]));
  const revByChapter = new Map(
    db.revisions.filter((r) => r.chapterId).map((r) => [r.chapterId!, r]),
  );

  // Build echoes for 30, 90, 180, 365 days ago (±2 day grace window)
  const offsets: Array<30 | 90 | 180 | 365> = [30, 90, 180, 365];
  const echoes: OnThisDayEcho[] = [];

  for (const offsetDays of offsets) {
    const target = addDays(today, -offsetDays);
    const windowStart = addDays(target, -2);
    const windowEnd = addDays(target, 2);

    // Priority 1: revision history entry near that date
    let foundRev: {
      date: string;
      subjectCode?: string;
      chapterTitle: string;
      prevConf: string;
      curStab: number;
    } | null = null;
    for (const rev of db.revisions) {
      const hit = (rev.history ?? []).find((h) => inRange(isoDay(h.date, tzOffset), windowStart, windowEnd));
      if (hit) {
        const subj = subjMap.get(rev.subjectId);
        foundRev = {
          date: isoDay(hit.date, tzOffset)!,
          subjectCode: subj?.code,
          chapterTitle: rev.chapterTitle,
          prevConf: hit.confidence,
          curStab: Math.round(rev.fsrs?.stability ?? rev.intervalDays),
        };
        break;
      }
    }
    if (foundRev) {
      echoes.push({
        offsetDays,
        date: foundRev.date,
        subjectCode: foundRev.subjectCode,
        headline: `Revised ${foundRev.chapterTitle}`,
        thenSummary: `Rated ${foundRev.prevConf.toUpperCase()} confidence`,
        nowSummary: `Now at ${foundRev.curStab}d stability`,
      });
      continue;
    }

    // Priority 2: PYQ log near that date
    let foundPyq: OnThisDayEcho | null = null;
    for (const subj of db.subjects) {
      const log = (subj.pyqLogs ?? []).find((l) => inRange(isoDay(l.date, tzOffset), windowStart, windowEnd));
      if (log) {
        foundPyq = {
          offsetDays,
          date: isoDay(log.date, tzOffset)!,
          subjectCode: subj.code,
          headline: `Logged ${log.count} PYQs in ${subj.name}`,
          thenSummary: `${log.correctCount !== undefined ? `${log.correctCount}/${log.count} correct` : `${log.count} attempted`}`,
          nowSummary: `${subj.pyqSolved} total PYQs solved${subj.pyqAccuracyPct ? ` · ${Math.round(subj.pyqAccuracyPct)}% acc` : ''}`,
        };
        break;
      }
    }
    if (foundPyq) {
      echoes.push(foundPyq);
      continue;
    }

    // Priority 3: completed lecture near that date
    let foundLec: OnThisDayEcho | null = null;
    for (const subj of db.subjects) {
      for (const ch of subj.chapters ?? []) {
        const lec = (ch.lectures ?? []).find(
          (l) => l.completed && inRange(isoDay(l.completedAt, tzOffset), windowStart, windowEnd),
        );
        if (lec) {
          const rev = revByChapter.get(ch.id);
          foundLec = {
            offsetDays,
            date: isoDay(lec.completedAt, tzOffset)!,
            subjectCode: subj.code,
            headline: `Finished ${lec.title}`,
            thenSummary: `${subj.code} · ${ch.title}`,
            nowSummary: rev
              ? `FSRS stability: ${Math.round(rev.fsrs?.stability ?? rev.intervalDays)}d`
              : `${ch.lectures.filter((x) => x.completed).length}/${ch.lectures.length} lectures done`,
          };
          break;
        }
      }
      if (foundLec) break;
    }
    if (foundLec) echoes.push(foundLec);
  }

  return {
    today,
    earliestActivityDate,
    daysTracked,
    echoes,
  };
}
