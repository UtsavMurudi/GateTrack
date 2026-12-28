import type { AppDatabase, GateGrindSyncPayload } from '@shared/types';
import { addDays } from '@shared/services/dateUtils';

/**
 * Generates a realistic, deterministic fake GATE Grind sync payload relative to the
 * current demo workspace so visitors can try the real SyncDiffModal preview/apply workflow.
 */
export function buildSampleGateGrindPayload(db: AppDatabase, today: string): GateGrindSyncPayload {
  const byCode = (code: string) => db.subjects.find((s) => s.code === code);
  const os = byCode('OS');
  const dbms = byCode('DBMS');
  const cn = byCode('CN');

  const subjects = [
    os
      ? {
          name: os.name,
          code: os.code,
          pyqSolved: Math.min(os.pyqTarget, os.pyqSolved + 12),
          pyqTarget: os.pyqTarget,
          accuracyPercent: 75.4,
        }
      : null,
    dbms
      ? {
          name: dbms.name,
          code: dbms.code,
          pyqSolved: Math.min(dbms.pyqTarget, dbms.pyqSolved + 9),
          pyqTarget: dbms.pyqTarget,
          accuracyPercent: 76.2,
        }
      : null,
    cn
      ? {
          name: cn.name,
          code: cn.code,
          pyqSolved: Math.min(cn.pyqTarget, cn.pyqSolved + 15),
          pyqTarget: cn.pyqTarget,
          accuracyPercent: 67.5,
        }
      : null,
  ].filter((x): x is NonNullable<typeof x> => Boolean(x));

  return {
    source: 'gategrind',
    capturedAt: new Date().toISOString(),
    branch: 'CS',
    routesScanned: ['progress', 'lists', 'tests', 'aptitude'],
    subjects,
    lists: [
      {
        id: 'gg-list-os-sync',
        name: 'OS Tricky Sync & Paging PYQs',
        itemCount: 33,
        updatedAt: today,
        subjectName: os?.name ?? 'Operating System',
        showOnPass: 'all',
      },
      {
        id: 'gg-list-cn-tcp',
        name: 'CN TCP Flow & Congestion Control',
        itemCount: 19,
        updatedAt: today,
        subjectName: cn?.name ?? 'Computer Networks',
        showOnPass: '2plus',
      },
    ],
    tests: [
      {
        title: 'CN Transport Layer Checkpoint',
        kind: 'checkpoint',
        attemptId: `gg-demo-sample-${today}`,
        subjectName: cn?.name ?? 'Computer Networks',
        score: 18.5,
        maxScore: 25,
        accuracyPercent: 78.0,
        status: 'completed',
        dateHint: addDays(today, 0),
      },
    ],
  };
}
