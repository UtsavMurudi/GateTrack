export interface GateGrindApiSubject {
  name: string;
  pyqSolved: number;
  pyqTotal: number;
  pyqTarget: number;
  accuracyPercent?: number;
  checkpointsDone: number;
  checkpointsTotal: number;
}

export interface GateGrindApiTest {
  attemptId?: string;
  title: string;
  kind: string;
  status?: string;
  score?: number;
  maxScore?: number;
  dateHint?: string;
  subjectName?: string;
  questionDetails?: Array<{
    questionRef: string;
    status: string;
    marks?: number;
    timeSeconds?: number;
  }>;
}

export interface GateGrindApiPayload {
  source: string;
  strategy: string;
  apiVersion: number;
  capturedAt: string;
  branch: string;
  branches?: string[];
  routesScanned: string[];
  subjects: GateGrindApiSubject[];
  aptitude: {
    dailyCompleted: boolean;
    timedTestsTaken: number;
    topics: Array<{
      title: string;
      completed?: boolean;
      attempts?: number;
      accuracyPercent?: number;
    }>;
  };
  lists: Array<{
    id: string;
    name: string;
    itemCount: number;
    url?: string;
  }>;
  tests: GateGrindApiTest[];
  progress: {
    branch: string;
    overallPyqSolved: number;
    overallPyqTotal: number;
    syllabusDone: number;
    syllabusTotal: number;
    streakDays?: number;
    bestStreakDays?: number;
    accuracyPercent?: number;
    totalAttempts?: number;
    correctAttempts?: number;
  };
  warnings?: string[];
}

export declare function gateGrindApiCore(
  env?: unknown,
  options?: { apiBase?: string; token?: string; fetchFn?: typeof fetch },
): Promise<GateGrindApiPayload>;
