// Canonical shared domain types for GATE Command Center.
// Zero runtime imports so frontend views can safely `import type` directly.

export type ThemeMode = 'auto' | 'light' | 'dark';
export type SourceKind = 'batch' | 'khazana';
export type SourceSwitchMode = 'merge_keep_progress' | 'switch_archive_old' | 'supplementary';

export interface SubjectSourceBinding {
  kind: SourceKind;
  sourceUrl?: string;
  programLabel?: string;
  facultyName?: string;
  switchMode: SourceSwitchMode;
  lastScannedAt?: string;
}
export type ConfidenceLevel = 'low' | 'medium' | 'high';
export type BlockType = 'lecture' | 'dpp' | 'pyq' | 'revision' | 'test';
export type BlockStatus = 'pending' | 'completed' | 'skipped';
export type LedAccent = 'amber' | 'olive' | 'cobalt' | 'red';
export type PrepPhase =
  | 'Foundation'
  | 'Deep PYQ Grind'
  | 'Mock & Revision'
  | 'Exam Sprint';

export interface Lecture {
  id: string;
  title: string;
  order: number;
  durationMinutes: number;
  actualMinutes?: number;
  completed: boolean;
  completedAt?: string;
  notes?: string;
  originTag?: string;
  source?: 'pw' | 'manual' | 'import';
  externalId?: string;
  /** Planner reference date only; timetable scheduling ignores this and keeps lectures pending in queue. */
  plannedDate?: string;
  /** Set when the user edits planned minutes; future PW sync preserves this manual duration. */
  durationOverride?: boolean;
}

export interface Chapter {
  id: string;
  subjectId: string;
  title: string;
  order: number;
  lectures: Lecture[];
  notes?: string;
  originTag?: string;
  autoAddedToRevision?: boolean;
  externalId?: string;
}

export interface DppItem {
  id: string;
  subjectId: string;
  chapterId?: string;
  chapterTag?: string;
  title: string;
  questionCount?: number;
  solvedCount?: number;
  estimatedMinutes: number;
  actualMinutes?: number;
  completed: boolean;
  completedAt?: string;
  notes?: string;
  source?: 'pw' | 'manual' | 'import';
  externalId?: string;
  /** Planner reference date / syllabus metadata (not used by timetable scheduling). */
  plannedDate?: string;
  syllabus?: string;
  originTag?: string;
}

export interface SubjectPlanSection {
  id: string;
  label: string;
  targetHours: number;
  sourceFile?: string;
  originTag?: string;
  chapterIds: string[];
  lastRebalancedAt?: string;
}

export interface PlannedTest {
  id: string;
  subjectId: string;
  title: string;
  kind: 'weekly' | 'full_syllabus' | 'other';
  plannedDate: string; // YYYY-MM-DD reference date
  syllabus: string;
  chapterTitles?: string[];
  estimatedMinutes?: number;
  actualMinutes?: number;
  completed?: boolean;
  completedAt?: string;
  notes?: string;
  source?: 'pw' | 'manual' | 'import';
  externalId?: string;
}

export interface PyqLog {
  id: string;
  subjectId: string;
  chapterId?: string;
  date: string; // YYYY-MM-DD
  count: number;
  correctCount?: number;
  minutesSpent?: number;
  source: 'manual' | 'gategrind' | 'import' | 'gateoverflow' | 'gateoverflow_daily';
  note?: string;
  externalId?: string;
}

export interface MockStats {
  completed: number;
  total: number;
  averageScore?: number;
  lastUpdatedAt?: string;
}

export interface Subject {
  id: string;
  code: string;
  name: string;
  accent?: LedAccent;
  order: number;
  chapters: Chapter[];
  dpps: DppItem[];
  pyqTarget: number;
  pyqSolved: number;
  pyqAccuracyPct?: number;
  syllabusCheckpoints?: { done: number; total: number };
  pyqLogs: PyqLog[];
  mockStats?: MockStats;
  sourceBinding?: SubjectSourceBinding;
  archivedChapters?: Chapter[];
  lastSyncedAt?: string;
  source?: 'pw' | 'gategrind' | 'manual' | 'import';
  /** Sum of planSections targetHours * 60. */
  targetLectureMinutes?: number;
  planSections?: SubjectPlanSection[];
  /** Planner tests live separately from gateGrindSnapshot.tests so GATE Grind sync cannot erase them. */
  plannedTests?: PlannedTest[];
}

export interface RevisionHistoryEntry {
  date: string; // YYYY-MM-DD
  confidence: ConfidenceLevel;
  prevStage: number;
  nextStage: number;
  prevIntervalDays: number;
  nextIntervalDays: number;
  actionMethod: string;
  note?: string;
  overrideStageIndex?: number;
  prevConfidence?: ConfidenceLevel;
  prevLastRevisedDate?: string;
  prevNextDueDate?: string;
  prevLastStepBack?: boolean;
  prevActionMethod?: string;
  prevFsrs?: FsrsState;
}

export interface FsrsState {
  stability: number; // days until retrievability drops to 90%
  difficulty: number; // 1..10
  reps: number;
  lapses: number;
  desiredRetention?: number;
}

export interface RevisionRow {
  id: string;
  subjectId: string;
  subjectName: string;
  chapterId?: string;
  chapterTitle: string;
  stageIndex: number; // 0..7 => [3,7,14,30,60,120,180,240]
  intervalDays: number;
  completedDate?: string; // YYYY-MM-DD manual/original chapter completion date
  lastRevisedDate: string; // YYYY-MM-DD
  nextDueDate: string; // YYYY-MM-DD
  confidence: ConfidenceLevel;
  totalRevisions: number;
  autoAdded: boolean;
  lastStepBack?: boolean;
  actionMethod: string;
  notes?: string;
  history: RevisionHistoryEntry[];
  fsrs?: FsrsState;
}

export interface EnrichedRevisionRow extends RevisionRow {
  daysSinceRevision: number;
  daysOverdue: number;
  isDue: boolean;
  urgencyScore: number;
  stageLabel: string;
  retrievabilityPct?: number;
  fsrsStabilityDays?: number;
  fsrsDifficulty?: number;
  previewIntervals?: Record<ConfidenceLevel, number>;
}

export interface ScheduledBlock {
  id: string;
  type: BlockType;
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  chapterId?: string;
  lectureId?: string;
  dppId?: string;
  revisionId?: string;
  testId?: string;
  pyqTestId?: string;
  pyqDailyDate?: string;
  title: string;
  plannedMinutes: number;
  adjustedMinutes: number;
  actualMinutes?: number;
  status: BlockStatus;
  locked: boolean;
  completedAt?: string;
  order: number;
  meta?: string;
  confidence?: ConfidenceLevel;
}

export interface DayPlan {
  date: string; // YYYY-MM-DD
  frozen: boolean;
  closed: boolean;
  capacityMinutes: number;
  plannedMinutes: number;
  adjustedMinutes: number;
  blocks: ScheduledBlock[];
  dailyPaceFactor?: number;
  ewmaAfter?: number;
  closedAt?: string;
  note?: string;
}

export interface TickTickSession {
  id: string;
  type: 0 | 1; // 0 = Pomodoro (legacy/ignored), 1 = Stopwatch
  title: string;
  taskId?: string;
  taskTitle?: string;
  tags: string[];
  startTime: string;
  endTime: string;
  durationMinutes: number;
  date: string; // YYYY-MM-DD in local timezone
  subjectId?: string;
  autoMatchedBy?: string;
  manualAssignment?: boolean;
  cachedAt: string;
}

export interface TickTickTaskSyncSettings {
  enabled: boolean;
  autoSync: boolean;
  projectId?: string;
  projectName?: string;
  horizonDays: 1 | 7 | 14;
  includeSkipped: boolean;
}

export interface TickTickTaskLink {
  identityKey: string;
  taskId: string;
  projectId: string;
  date: string; // YYYY-MM-DD last pushed
  status: BlockStatus;
  fingerprint: string;
  lastPushedAt: string; // ISO timestamp
  lastBlockId?: string;
}

export interface TickTickTaskSyncResult {
  ok: boolean;
  skipped?: boolean;
  reason?: string;
  created: number;
  updated: number;
  completed: number;
  reopened: number;
  deleted: number;
  unchanged: number;
  failed: number;
  errors: string[];
  syncedAt: string;
  horizonDays: number;
  projectId?: string;
  projectName?: string;
}

export interface TickTickProject {
  id: string;
  name: string;
  color?: string;
  kind?: string;
  closed?: boolean;
}

export interface TickTickCache {
  sessions: TickTickSession[];
  taskTitles: Record<string, string>;
  lastSyncedAt?: string;
  taskLinks?: Record<string, TickTickTaskLink>;
  lastTaskSyncAt?: string;
}

export interface MasteryWeights {
  lectures: number;
  dpps: number;
  pyqs: number;
}

export type TimetableGoalMode =
  | 'hours_per_day'
  | 'active_in_days'
  | 'syllabus_in_days';

export interface TimetableGoal {
  mode: TimetableGoalMode;
  targetDate?: string; // YYYY-MM-DD fixed deadline for syllabus_in_days / shared active deadline
  includeDpps: boolean;
  includePyqs: boolean;
  includeRevisions: boolean;
  includeTests?: boolean;
}

export interface SubjectGoalStatus {
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  remainingLectures: number;
  remainingDpps: number;
  remainingPyqs: number;
  remainingTests?: number;
  remainingMinutes: number;
  remainingAdjustedMinutes: number;
  targetDate?: string;
  daysUntilTarget?: number;
  requiredMinutesPerDay?: number;
  projectedFinishDate?: string;
  isComplete: boolean;
}

export interface GoalSummary {
  mode: TimetableGoalMode;
  targetDate?: string;
  daysUntilTarget?: number;
  dailyCapacityMinutes: number;
  requiredMinutesPerDay: number;
  daysBehind: number;
  activeSubjectCount: number;
  activeRemainingMinutes: number;
  activeRemainingAdjustedMinutes: number;
  syllabusRemainingMinutes: number;
  syllabusRemainingAdjustedMinutes: number;
  activeProjectedFinishDate?: string;
  syllabusProjectedFinishDate?: string;
  status: 'no_active_subjects' | 'all_done' | 'on_track' | 'tight' | 'behind';
  subjectStatuses: SubjectGoalStatus[];
  completedSubjectIds: string[];
}

export interface AppSettings {
  examDate: string; // YYYY-MM-DD, default 2028-02-05
  timezoneOffset: string; // e.g. '+0530'
  weekdayCapacityMinutes: number;
  weekendCapacityMinutes: number;
  dppDefaultMinutes: number;
  pyqBlockMinutes: number;
  revisionBlockMinutes: number;
  masteryWeights: MasteryWeights;
  paceEwmaAlpha: number; // 0.35
  themeMode: ThemeMode;
  dailyEffortTargetMinutes: number;
  weeklyEffortTargetMinutes: number;
  autoApplyGateGrindApi?: boolean;
  activeSubjectIds?: string[];
  subjectTargetDates?: Record<string, string>; // subjectId -> YYYY-MM-DD
  timetableGoal?: TimetableGoal;
  srDesiredRetention?: number; // 0.85..0.94 (default 0.90) for FSRS-6
  ticktickTaskSync?: TickTickTaskSyncSettings;
  examBranch?: GateBranchCode;
  secondaryBranch?: GateBranchCode;
  pyqSettings?: PyqSettings;
}

export interface PaceHistoryEntry {
  date: string;
  plannedMinutes: number;
  actualMinutes: number;
  dailyFactor: number;
  prevEwma?: number;
  ewmaAfter: number;
  completedBlocks: number;
  rolledOverBlocks: number;
}

export interface AppMeta {
  schemaVersion: number;
  isDemo: boolean;
  prepStartDate?: string; // YYYY-MM-DD baseline anchor for countdown progress
  lastDateOpened: string; // YYYY-MM-DD
  currentPaceFactor: number;
  paceHistory: PaceHistoryEntry[];
  setupDismissed: boolean;
  onboardingCompletedAt?: string;
  onboardingVersion?: number;
  lastPwSyncAt?: string;
  lastGateGrindSyncAt?: string;
  lastTickTickSyncAt?: string;
  lastBackupAt?: string;
}

export type ListPassRule = 'all' | '2plus' | '3plus';

export interface GateGrindAptitudeTopic {
  title: string;
  weightage?: string;
  completed?: boolean;
  attempts?: number;
  accuracyPercent?: number;
}

export interface GateGrindSavedList {
  id: string;
  name: string;
  itemCount: number;
  url?: string;
  updatedAt?: string;
  subjectId?: string;
  subjectName?: string;
  showOnPass: ListPassRule;
}

export interface GateGrindTestQuestionDetail {
  questionRef: string;
  topic?: string;
  status: 'correct' | 'wrong' | 'unattempted';
  marks?: number;
  timeSeconds?: number;
}

export interface GateGrindTestAttempt {
  title: string;
  kind:
    | 'regular_mock'
    | 'custom_mock'
    | 'subject_test'
    | 'aptitude_daily'
    | 'aptitude_timed'
    | 'checkpoint';
  attemptId?: string;
  subjectId?: string;
  subjectName?: string;
  score?: number;
  maxScore?: number;
  accuracyPercent?: number;
  status?: 'completed' | 'in_progress' | 'locked' | 'not_started';
  dateHint?: string;
  questionDetails?: GateGrindTestQuestionDetail[];
}

export interface GateGrindProgressSnapshot {
  branch?: string;
  overallPyqSolved?: number;
  overallPyqTotal?: number;
  syllabusDone?: number;
  syllabusTotal?: number;
  streakDays?: number;
  bestStreakDays?: number;
  accuracyPercent?: number;
  totalAttempts?: number;
  correctAttempts?: number;
  apiVersion?: number;
  capturedAt: string;
  routesScanned: string[];
  aptitude: {
    dailyCompleted?: boolean;
    timedTestsTaken?: number;
    topics: GateGrindAptitudeTopic[];
  };
  lists: GateGrindSavedList[];
  tests: GateGrindTestAttempt[];
}

export interface SyncAuditEntry {
  id: string;
  at: string;
  source: 'gategrind' | 'ticktick';
  ingress?: 'direct-pull' | 'manual-apply' | 'preview-auto-apply';
  apiMode?: boolean;
  autoApplied?: boolean;
  added: number;
  updated: number;
  kept: number;
  warnings: string[];
  snapshotBackupFilename?: string;
}

export interface AppDatabase {
  meta: AppMeta;
  settings: AppSettings;
  subjects: Subject[];
  revisions: RevisionRow[];
  timetable: Record<string, DayPlan>;
  ticktickCache: TickTickCache;
  gateGrindSnapshot?: GateGrindProgressSnapshot;
  syncAuditLog?: SyncAuditEntry[];
  studySessions?: StudySession[];
  pyqAttempts?: Record<string, PyqQuestionRecord>;
  pyqAnswerOverrides?: Record<string, PyqAnswerOverride>;
  pyqDifficultyOverrides?: Record<string, PyqDifficulty>;
  pyqBookmarks?: string[];
  pyqTopicMappings?: Record<string, PyqTopicMapping>;
  pyqTests?: PyqTestSession[];
  pyqSeriesCollections?: PyqSeriesCollection[];
  pyqDailyChallenges?: Record<string, DailyChallengeRecord>;
}

export type StudyClockRange = 'week' | '30d' | 'all';

export interface StudySession {
  id: string;
  source: 'stopwatch';
  blockId?: string;
  subjectId?: string;
  subjectCode?: string;
  kind: BlockType;
  title: string;
  startTime: string; // ISO UTC
  endTime: string; // ISO UTC
  durationMinutes: number;
  date: string; // YYYY-MM-DD in local timezone
}

export interface StudyClockInterval {
  id: string;
  source: 'stopwatch';
  title: string;
  subjectId?: string;
  subjectCode?: string;
  kind?: BlockType;
  startTime: string;
  endTime: string;
  startMinute: number; // 0..1440 local minute-of-day
  endMinute: number; // 0..1440
  durationMinutes: number;
}

export interface StudyClockGap {
  startMinute: number; // 0..1440
  endMinute: number; // 0..1440
  durationMinutes: number;
  isFuture?: boolean;
}

export interface StudyClockMarker {
  id: string;
  kind: 'lecture' | 'dpp' | 'block';
  title: string;
  subjectCode?: string;
  minute: number; // 0..1440
  at: string; // ISO timestamp
}

export interface ComparisonBucket {
  key: string; // 'Mon'..'Sun' or 'W1'..'W5'
  label: string; // e.g. 'Mon' or 'W5 (3d)'
  detailLabel: string; // e.g. 'Dec 22' or 'Days 29–31'
  daysInBucket: number;
  currentMinutes: number;
  previousMinutes: number;
  deltaMinutes: number;
  date?: string; // Present on week buckets for click-to-jump
  isToday?: boolean;
  isFuture: boolean;
}

export interface PeriodComparison {
  buckets: ComparisonBucket[];
  currentTotalMinutes: number;
  previousTotalMinutes: number;
  deltaMinutes: number;
  deltaPct: number | null;
  bestLabel: string | null;
  bestMinutes: number;
  prevBestMinutes: number;
  avgMinutes: number; // across elapsed buckets (including 0m rest days/buckets)
  prevAvgMinutes: number;
  daysStudied: number;
  periodDays: number;
  elapsedDays: number;
  label: string;
  prevLabel: string;
}

export interface DaySessionLogItem {
  id: string;
  source: 'stopwatch';
  title: string;
  subjectId?: string;
  subjectCode?: string;
  kind?: BlockType;
  startTime: string;
  endTime: string;
  startMinute: number;
  endMinute: number;
  durationMinutes: number;
  deletable: boolean;
}

export type StudyChronotype =
  | 'Dawn Chaser'
  | 'Early Bird'
  | 'Midday Grinder'
  | 'Afternoon Sprinter'
  | 'Evening Scholar'
  | 'Night Owl'
  | 'Midnight Marathon'
  | 'Split-Shift'
  | 'All-Day Engine';

export interface RidgelineWeekRow {
  weekNumber: number; // 1..52 (oldest top -> selected week bottom)
  weekStart: string; // YYYY-MM-DD (Monday)
  weekEnd: string; // YYYY-MM-DD (Sunday)
  label: string; // 'Week 1'..'Week 52'
  rangeLabel: string; // 'Dec 21 – Dec 27'
  hourlyMinutes: number[]; // length 24 (0..23)
  totalMinutes: number;
  peakHour: number | null;
}

export interface StudyClockResponse {
  date: string;
  today: string;
  timezoneOffset: string;
  clockRange: StudyClockRange;
  weekComparison: PeriodComparison;
  monthComparison: PeriodComparison;
  hourlyMinutes: number[]; // index 0..23 = 12 AM .. 11 PM
  peakHour: number | null;
  peakHourMinutes: number;
  chronotype: StudyChronotype | null;
  chronotypeNote: string | null;
  clockTotalMinutes: number;
  // Full 12:00 AM -> 12:00 AM (1,440 min) breakdown for `date`
  dayTotalMinutes: 1440;
  nowMinute: number | null;
  dayStudiedMinutes: number;
  dayUnstudiedElapsedMinutes: number;
  dayRemainingMinutes: number;
  longestUnstudiedGap: StudyClockGap | null;
  // Secondary waking-hours window (6:00 AM -> 12:00 AM, 1,080 min)
  daytimeWindowStartMinute: 360;
  daytimeWindowEndMinute: 1440;
  daytimeStudiedMinutes: number;
  daytimeUnstudiedElapsedMinutes: number;
  daytimeLongestGap: StudyClockGap | null;
  intervals: StudyClockInterval[];
  gaps: StudyClockGap[];
  markers: StudyClockMarker[];
  dayLog: DaySessionLogItem[];
  // Calendar-year study ridgeline starting Jan 1 of the selected year (Week 1 top -> Week 52 bottom)
  ridgelineWeeks: RidgelineWeekRow[];
  ridgelinePeakHour: number | null;
  ridgelineYearTotalMinutes: number;
  ridgelineActiveWeeks: number;
}

export interface MasteryBreakdown {
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  accent?: LedAccent;
  lecturesDone: number;
  lecturesTotal: number;
  lecturesPct: number;
  dppsDone: number;
  dppsTotal: number;
  dppsPct: number;
  pyqSolved: number;
  pyqTarget: number;
  pyqPct: number;
  pyqAccuracyPct?: number;
  pyqEffectivePct?: number;
  effectiveWeights: MasteryWeights;
  masteryPct: number;
}

export interface OverallMasterySummary {
  overallPct: number;
  lecturesDone: number;
  lecturesTotal: number;
  dppsDone: number;
  dppsTotal: number;
  pyqSolved: number;
  pyqTarget: number;
  subjects: MasteryBreakdown[];
}

export interface CountdownInfo {
  today: string;
  examDate: string;
  daysRemaining: number;
  totalWindowDays: number;
  progressPct: number;
  phase: PrepPhase;
  projectedFinishDate?: string;
  bufferDays?: number;
  remainingLectureMinutes: number;
  remainingAdjustedMinutes: number;
}

// --- Sync Payloads & Diff Preview ---

export interface IncomingGateGrindSubject {
  name: string;
  code?: string;
  pyqSolved?: number;
  pyqTarget?: number;
  pyqTotal?: number;
  accuracyPercent?: number;
  checkpointsDone?: number;
  checkpointsTotal?: number;
  mocksCompleted?: number;
  mocksTotal?: number;
  averageScore?: number;
  note?: string;
}

export interface GateGrindPayloadTotals {
  pyqSolved?: number;
  pyqTotal?: number;
  overallPercent?: number;
  mockCount?: number;
  checkpointCount?: number;
  listCount?: number;
  aptitudeTopicCount?: number;
  testCount?: number;
  subjectCount?: number;
}

export interface GateGrindSyncPayload {
  source?: string;
  capturedAt?: string;
  strategy?: string;
  apiVersion?: number;
  branches?: string[];
  branch?: string;
  routesScanned?: string[];
  subjects: IncomingGateGrindSubject[];
  aptitude?: GateGrindProgressSnapshot['aptitude'];
  lists?: Array<Partial<GateGrindSavedList> & { name: string; itemCount?: number }>;
  tests?: GateGrindTestAttempt[];
  progress?: {
    branch?: string;
    overallPyqSolved?: number;
    overallPyqTotal?: number;
    syllabusDone?: number;
    syllabusTotal?: number;
    streakDays?: number;
    bestStreakDays?: number;
    accuracyPercent?: number;
    totalAttempts?: number;
    correctAttempts?: number;
  };
  totals?: GateGrindPayloadTotals;
  warnings?: string[];
}

export type SyncDiffStatus = 'added' | 'updated' | 'kept';

export interface SyncDiffItem {
  id: string;
  kind: 'subject' | 'chapter' | 'lecture' | 'dpp' | 'pyq' | 'mock' | 'aptitude' | 'list' | 'progress';
  status: SyncDiffStatus;
  subjectName: string;
  resolvedSubjectId?: string;
  resolvedSubjectName?: string;
  path: string;
  summary: string;
  before?: Record<string, string | number | boolean | undefined>;
  after?: Record<string, string | number | boolean | undefined>;
  preservedFields?: string[];
}

export interface SyncPreviewResult {
  previewId: string;
  kind: 'gategrind';
  createdAt: string;
  apiMode?: boolean;
  autoApplied?: boolean;
  warnings?: string[];
  counts: {
    added: number;
    updated: number;
    kept: number;
  };
  items: SyncDiffItem[];
}

export interface SyncApplyRequest {
  previewId?: string;
  payload?: GateGrindSyncPayload;
  overwritePyqSolved?: boolean;
}

export interface PendingPreviewSummary {
  previewId: string;
  kind: 'gategrind';
  createdAt: string;
  counts: {
    added: number;
    updated: number;
    kept: number;
  };
  subjectNames: string[];
}

export interface SyncApplyResult {
  applied: boolean;
  kind: 'gategrind';
  counts: {
    added: number;
    updated: number;
    kept: number;
  };
  autoAddedRevisions: number;
  subjects: Subject[];
}

export interface ParsedTextResult {
  detectedKind: 'gategrind';
  subjectName?: string;
  pyqEntries: IncomingGateGrindSubject[];
  warnings: string[];
  gateGrindPayload: GateGrindSyncPayload;
}

// --- Timetable Close Day ---

export interface CloseDayLectureOverride {
  blockId: string;
  actualMinutes?: number;
  completed?: boolean;
}

export interface CloseDayRequest {
  date?: string; // defaults to today
  totalActualMinutes?: number;
  blockOverrides?: CloseDayLectureOverride[];
  note?: string;
}

export interface CloseDayResult {
  closedDate: string;
  nextToday: string;
  plannedMinutes: number;
  actualMinutes: number;
  dailyPaceFactor: number;
  previousEwma: number;
  newEwma: number;
  completedBlocks: number;
  rolledOverBlocks: number;
  recalculatedDates: string[];
  timetable: DayPlan[];
}

export interface ReopenDayResult {
  reopenedDate: string;
  previousEwma: number;
  restoredEwma: number;
  recalculatedDates: string[];
  timetable: DayPlan[];
}

// --- TickTick ---

export interface TickTickStatus {
  configured: boolean;
  envPath: string;
  lastSyncedAt?: string;
  cachedSessionCount: number;
  unassignedCount: number;
  timezoneOffset: string;
  taskSyncEnabled?: boolean;
  taskSyncAuto?: boolean;
  taskSyncProjectId?: string;
  taskSyncProjectName?: string;
  taskSyncHorizonDays?: 1 | 7 | 14;
  taskSyncIncludeSkipped?: boolean;
  linkedTaskCount?: number;
  lastTaskSyncAt?: string;
  lastTaskSyncError?: string;
}

export interface GateGrindDirectStatus {
  configured: boolean;
  envPath: string;
  lastSyncedAt?: string;
}

export interface TickTickFocusResponse {
  date: string;
  rangeStart: string;
  rangeEnd: string;
  timezoneOffset: string;
  source: 'live' | 'cache' | 'cache_fallback';
  warning?: string;
  dailyTotalMinutes: number;
  weeklyTotalMinutes: number;
  stopwatchMinutes: number;
  unassignedMinutes: number;
  unassignedCount: number;
  bySubject: Array<{
    subjectId: string;
    subjectCode: string;
    subjectName: string;
    minutes: number;
    stopwatchMinutes: number;
  }>;
  sessions: TickTickSession[];
  allCachedSessions: TickTickSession[];
}

// --- Backups, Diagnostics & Activity ---

export interface BackupInfo {
  filename: string;
  createdAt: string;
  sizeBytes: number;
  retentionTier?: 'recent' | 'daily' | 'weekly' | 'monthly';
}

export interface BackupVerificationResult {
  filename: string;
  valid: boolean;
  checkedAt: string;
  sizeBytes: number;
  subjectsCount?: number;
  lecturesCount?: number;
  revisionsCount?: number;
  error?: string;
}

export interface DiagnosticsReport {
  generatedAt: string;
  schemaVersion: number;
  nodeVersion: string;
  uptimeSeconds: number;
  dbSizeBytes: number;
  backupCount: number;
  retentionPolicy: string;
  latestBackup: BackupVerificationResult | null;
  counts: {
    subjects: number;
    chapters: number;
    lectures: number;
    dpps: number;
    pyqLogs: number;
    revisions: number;
    plannedTests: number;
    dayPlans: number;
    ticktickSessions: number;
    gateGrindTests: number;
  };
  orphans: {
    revisions: number;
    timetableBlocks: number;
    ticktickSessions: number;
  };
  syncFreshness: {
    lastGateGrindSyncAt?: string;
    lastTickTickSyncAt?: string;
    lastBackupAt?: string;
  };
  logTails: {
    autostart: string[];
    server: string[];
    serverErr: string[];
  };
}

export type UpdateInstallMode = 'portable' | 'git';

export type UpdateJobState =
  | 'idle'
  | 'starting'
  | 'waiting_exit'
  | 'downloading'
  | 'verifying'
  | 'extracting'
  | 'pulling'
  | 'installing'
  | 'building'
  | 'restarting'
  | 'done'
  | 'error';

export interface UpdateJobStatus {
  state: UpdateJobState;
  mode?: UpdateInstallMode;
  currentVersion?: string;
  targetVersion?: string;
  message?: string;
  error?: string;
  startedAt?: string;
  updatedAt?: string;
  completedAt?: string;
}

export interface UpdateCheckStatus {
  currentVersion: string;
  latestVersion: string | null;
  updateAvailable: boolean;
  releaseUrl: string;
  releaseName?: string | null;
  publishedAt?: string | null;
  releaseNotes?: string | null;
  installMode: UpdateInstallMode;
  autoUpdateSupported: boolean;
  autoUpdateReason?: string;
  assetName?: string | null;
  assetUrl?: string | null;
  assetDigest?: string | null;
  checkedAt: string;
  source: 'live' | 'cache' | 'error';
  error?: string;
}

export interface ActivityHeatmapDay {
  date: string; // YYYY-MM-DD
  level: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;
  tier?: 'empty' | 'partial' | 'baseline' | 'plus1' | 'plus2' | 'plus3' | 'plus4' | 'plus5';
  extraUnits?: number;
  plannedBlocks?: number;
  score: number;
  isActive: boolean;
  isPenalty?: boolean;
  missedBlocks?: number;
  isToday: boolean;
  isFuture?: boolean;
  lecturesDone: number;
  dppsDone: number;
  pyqsSolved: number;
  revisionsDone: number;
  blocksDone: number;
  ticktickMinutes: number;
  stopwatchMinutes?: number;
}

export interface DoneListItem {
  id: string;
  kind: 'lecture' | 'dpp' | 'pyq' | 'revision' | 'block' | 'ticktick' | 'stopwatch';
  title: string;
  subjectCode?: string;
  minutes?: number;
  detail?: string;
}

export interface NextWinMilestone {
  id: string;
  subjectId?: string;
  subjectCode?: string;
  title: string;
  remaining: number;
  total: number;
  pct: number;
  unit: string;
  targetTab: 'curriculum' | 'revision' | 'pyq' | 'timetable';
}

export interface SubjectTemplateSummary {
  id: string;
  code: string;
  name: string;
  accent?: LedAccent;
  chapterCount: number;
  lectureCount: number;
  dppCount: number;
  plannedTestCount: number;
}

export interface AppBootstrapResponse {
  today: string;
  meta: AppMeta;
  settings: AppSettings;
  subjects: Subject[];
  mastery: OverallMasterySummary;
  countdown: CountdownInfo;
  revisions: EnrichedRevisionRow[];
  todayPlan: DayPlan | null;
  futurePlans: DayPlan[];
  goalSummary?: GoalSummary;
  ticktickStatus: TickTickStatus;
  gateGrindSnapshot?: GateGrindProgressSnapshot;
  pyqOverview?: PyqOverview;
  activityHeatmap?: ActivityHeatmapDay[];
  doneListToday?: DoneListItem[];
  nextNearestWins?: NextWinMilestone[];
  effortSummary: {
    dailyTotalMinutes: number;
    weeklyTotalMinutes: number;
    stopwatchMinutes: number;
    unassignedMinutes: number;
    unassignedCount: number;
  };
  setupChecklist: {
    hasSubjects: boolean;
    hasActiveSubjects: boolean;
    hasPyqData: boolean;
    hasTickTickToken: boolean;
    hasGateGrindKey: boolean;
    hasCompletedBlock: boolean;
    examDateSet: boolean;
    hasRevisions: boolean;
  };
}

// --- Highlights: GATE Wrapped, Stats Poster & On This Day ---

export type WrappedPeriod = 'month' | 'quarter' | 'year';

export interface WrappedPersona {
  title: string;
  subtitle: string;
  statLine: string;
}

export interface WrappedSummary {
  period: WrappedPeriod;
  periodKey: string; // e.g. '2026-12', '2026-Q4', '2026'
  periodLabel: string; // e.g. 'DECEMBER 2026'
  startDate: string;
  endDate: string;
  availableKeys: Array<{ key: string; label: string }>;
  hasData: boolean;
  totalMinutes: number;
  totalSessions: number;
  totalLectures: number;
  totalDpps: number;
  totalPyqs: number;
  totalRevisions: number;
  bestStreakDays: number;
  activeDaysInPeriod: number;
  totalDaysInPeriod: number;
  activeCoveragePct: number;
  sharesSameDataNote?: string;
  miniBreakdown: Array<{
    label: string;
    activeDays: number;
    minutes: number;
  }>;
  persona: WrappedPersona;
  topSubject: {
    subjectId: string;
    code: string;
    name: string;
    minutes: number;
    sharePct: number;
    lecturesDone: number;
    dppsDone: number;
    pyqsSolved: number;
    lapsesRepaired: number;
  } | null;
  comebackChapter: {
    subjectCode: string;
    subjectName: string;
    chapterTitle: string;
    prevStabilityDays: number;
    currentStabilityDays: number;
    revisionsCount: number;
  } | null;
  studyRhythm: {
    activeDays: number;
    totalDays: number;
    coveragePct: number;
    peakDayLabel: string | null;
    peakDayMinutes: number;
    peakDayActions: number;
  };
  shareLine: string;
}

export type StatsPosterScope = 'month' | 'year' | 'all';

export interface StatsPosterResponse {
  scope: StatsPosterScope;
  periodLabel: string;
  totals: {
    hours: number;
    minutes: number;
    lectures: number;
    dpps: number;
    pyqs: number;
    revisions: number;
    mocksCompleted: number;
    longestStreak: number;
  };
  bySubject: Array<{
    subjectId: string;
    code: string;
    name: string;
    masteryPct: number;
    confidenceScore: number; // 0..100
    pyqAccuracyPct: number;
    hours: number;
  }>;
  byWeekday: Array<{ label: string; minutes: number; actions: number }>;
  favorites: Array<{
    slot: 'Top Subject' | 'Biggest Win' | 'Best Mock' | 'Deepest Memory';
    title: string;
    meta: string;
    accent: 'yellow' | 'sky' | 'emerald' | 'crimson';
  }>;
}

export interface OnThisDayEcho {
  offsetDays: 30 | 90 | 180 | 365;
  date: string;
  headline: string;
  thenSummary: string;
  nowSummary: string;
  subjectCode?: string;
}

export interface OnThisDayResponse {
  today: string;
  earliestActivityDate: string | null;
  daysTracked: number;
  echoes: OnThisDayEcho[];
}

// --- Multi-Branch GATE Overflow PDF PYQ Bank, 3-Mode Tests & Daily 15 ---

export type GateBranchCode =
  | 'CSE'
  | 'DA'
  | 'EC'
  | 'EE'
  | 'ME'
  | 'CE'
  | 'IN'
  | 'CH'
  | 'OTHER';

export type PyqQuestionType = 'MCQ' | 'MSQ' | 'NAT' | 'UNKNOWN';
export type PyqDifficulty = 'easy' | 'normal' | 'difficult' | 'untagged';
export type GaCategory = 'verbal' | 'quantitative' | 'analytical' | 'spatial' | 'quarantined';
export type PyqTestMode = 'regular_mock' | 'custom_mock' | 'subject_series' | 'daily_15';
export type PyqSubTab = 'bank' | 'tests' | 'daily' | 'tracker';

export interface PyqDeepLink {
  subTab?: PyqSubTab;
  subjectId?: string;
  chapterId?: string;
  testId?: string;
  search?: string;
}

export interface BranchSyllabusChapter {
  title: string;
  topics: string[];
  aliases?: string[];
}

export interface BranchSyllabusSubject {
  id: string;
  code: string;
  name: string;
  accent: LedAccent;
  isGeneralAptitude?: boolean;
  aliases?: string[];
  chapters: BranchSyllabusChapter[];
}

export interface BranchSyllabusTemplate {
  code: GateBranchCode;
  name: string;
  shortName: string;
  description: string;
  hasOfficialGoPdfs: boolean;
  subjects: BranchSyllabusSubject[];
}

export interface BranchSyllabusSummary {
  code: GateBranchCode;
  name: string;
  shortName: string;
  description: string;
  hasOfficialGoPdfs: boolean;
  subjectCount: number;
  chapterCount: number;
}

export interface BranchApplyResult {
  branch: GateBranchCode;
  secondaryBranch?: GateBranchCode;
  mode: 'merge' | 'replace';
  addedSubjects: number;
  skippedSubjects: number;
  replacedSubjects: number;
  preservedSubjects: number;
  backupFilename?: string;
}

export interface PyqQuestionLink {
  label: string;
  url: string;
  kind: 'gateoverflow' | 'answer' | 'external';
}

export interface PyqCropSegment {
  pdfId: string;
  page: number; // 1-indexed
  yStart: number; // normalized 0..1 from top of page
  yEnd: number; // normalized 0..1 from top of page
  pageWidth: number;
  pageHeight: number;
}

export interface PyqPdfSource {
  id: string;
  filename: string;
  origin: 'fetched' | 'local';
  relativePath: string;
  sizeBytes: number;
  pageCount: number;
  role: 'questions' | 'solutions' | 'ga' | 'combined';
  branchTags: GateBranchCode[];
  questionCount: number;
  sha256?: string;
  releaseTag?: string;
  mtimeMs: number;
}

export interface PyqQuestion {
  id: string; // canonical `go:<qid>` or `<pdfId>:p<page>:q<n>`
  qid?: string;
  sourcePdfId: string;
  sourcePriority: 'fetched' | 'local';
  subjectHint: string;
  topicHint: string;
  topicSlug: string;
  exam: string; // e.g. 'GATE CSE', 'GATE IT', 'GATE DA', 'GA'
  examYear?: number;
  examSet?: string; // e.g. 'Set 1', 'Set 2'
  questionNumber?: number;
  questionType: PyqQuestionType;
  marks: 1 | 2;
  options?: string[];
  answerKey?: string;
  hasKey: boolean;
  isQuarantinedGa?: boolean;
  gaCategory?: GaCategory;
  tags?: string[];
  difficulty?: PyqDifficulty;
  isDescriptive?: boolean;
  segments: PyqCropSegment[];
  links: PyqQuestionLink[];
  previewText?: string;
  croppedHeightWarning?: boolean;
}

export interface PyqPaperSummary {
  id: string;
  title: string;
  exam: string;
  examYear: number;
  examSet?: string;
  questionIds: string[];
  totalQuestions: number;
  totalMarks: number;
  keyedCount: number;
  recommendedMinutes: number;
  isPartial: boolean;
}

export interface PyqIndexTopic {
  slug: string;
  subjectHint: string;
  topicHint: string;
  count: number;
  keyedCount: number;
  isQuarantinedGa?: boolean;
  gaCategory?: GaCategory;
}

export interface PyqIndexWarning {
  code: 'degenerate_crop' | 'unparsed_answer' | 'duplicate_id' | 'parse_error';
  message: string;
  questionId?: string;
  pdfId?: string;
  page?: number;
}

export interface PyqIndex {
  schemaVersion: number;
  indexedAt: string;
  branchHint?: GateBranchCode;
  pdfs: PyqPdfSource[];
  questions: PyqQuestion[];
  papers: PyqPaperSummary[];
  topics: PyqIndexTopic[];
  tagCounts?: Record<string, number>;
  warnings: PyqIndexWarning[];
}

export interface PyqAnswerOverride {
  answerKey: string;
  questionType?: PyqQuestionType;
  marks?: 1 | 2;
  updatedAt: string;
  note?: string;
}

export interface PyqTopicMapping {
  subjectId: string;
  chapterId?: string;
  quarantined?: boolean;
  updatedAt: string;
}

export interface PyqAttemptEntry {
  id: string;
  at: string; // ISO timestamp
  mode: 'bank' | PyqTestMode | 'retake';
  testId?: string;
  response: string | string[];
  correct: boolean | null; // null = pending self-check
  skipped: boolean;
  selfChecked?: boolean;
  timeSeconds?: number;
}

export interface PyqQuestionRecord {
  questionId: string;
  subjectId?: string;
  chapterId?: string;
  attempts: PyqAttemptEntry[];
  latestAttemptAt?: string;
  latestCorrect?: boolean | null;
  latestResponse?: string | string[];
  latestSkipped?: boolean;
  solved: boolean;
  totalTimeSeconds: number;
}

export interface PyqTestItem {
  questionId: string;
  order: number;
  response?: string | string[];
  markedForReview?: boolean;
  skipped?: boolean;
  timeSeconds?: number;
  correct?: boolean | null;
  selfChecked?: boolean;
  answerKeySnapshot?: string;
  marks: 1 | 2;
  questionType: PyqQuestionType;
  examYear?: number;
}

export interface PyqTestPreset {
  id: string;
  name: string;
  count: number;
  subjectIds?: string[];
  chapterIds?: string[];
  questionTypes?: PyqQuestionType[];
  years?: number[];
  marks?: Array<1 | 2>;
  difficulties?: PyqDifficulty[];
  tags?: string[];
  fillUntaggedOnShortfall?: boolean;
  includeDescriptive?: boolean;
  onlyUnattempted?: boolean;
  onlyWrong?: boolean;
  onlyKeyed?: boolean;
  untimed?: boolean;
}

export interface PyqTestSession {
  id: string;
  title: string;
  mode: PyqTestMode;
  status: 'in_progress' | 'completed';
  strictMode?: boolean;
  untimed?: boolean;
  paperId?: string;
  seriesId?: string;
  seriesPaperIndex?: number;
  durationMinutes: number;
  elapsedSeconds: number;
  totalMarks: number;
  startedAt: string;
  updatedAt: string;
  completedAt?: string;
  lastAutosavedAt?: string;
  scheduledBlockId?: string;
  studySessionLogged?: boolean;
  items: PyqTestItem[];
  score?: number;
  maxScore?: number;
  accuracyPct?: number;
  correctCount?: number;
  wrongCount?: number;
  skippedCount?: number;
  pendingSelfCheckCount?: number;
}

export interface PyqSeriesPaperSlot {
  index: number;
  label: string;
  questionIds: string[];
  testId?: string;
  status: 'ready' | 'in_progress' | 'completed';
  score?: number;
  maxScore?: number;
}

export interface PyqSeriesCollection {
  id: string;
  name: string;
  subjectIds: string[];
  chapterIds?: string[];
  questionsPerPaper: number;
  paperCount: number;
  onlyKeyed?: boolean;
  questionTypes?: PyqQuestionType[];
  createdAt: string;
  regeneratedAt?: string;
  papers: PyqSeriesPaperSlot[];
}

export interface DailyChallengeRecord {
  date: string; // YYYY-MM-DD
  seed: string;
  questionIds: string[];
  testId?: string;
  gaCount: number;
  completingNowCount: number;
  completedCount: number;
  fallbackUsed: boolean;
  fallbackReason?: string;
  untimed?: boolean;
  durationMinutes: number;
  completedAt?: string;
  score?: number;
  maxScore?: number;
  accuracyPct?: number;
  autoPinnedBlockId?: string;
}

export interface PyqReleaseAsset {
  name: string;
  url: string;
  sizeBytes: number;
  contentType?: string;
  digest?: string;
  role: 'questions' | 'solutions' | 'ga' | 'combined';
  branchTags: GateBranchCode[];
  preselected: boolean;
}

export interface PyqReleaseInfo {
  tag: string;
  name: string;
  publishedAt: string;
  htmlUrl: string;
  assets: PyqReleaseAsset[];
  cachedAt: string;
  source?: 'live' | 'cache';
}

export interface PyqFetchProgress {
  state: 'idle' | 'downloading' | 'verifying' | 'indexing' | 'done' | 'error';
  releaseTag?: string;
  currentAsset?: string;
  assetIndex?: number;
  assetCount?: number;
  bytesDone: number;
  bytesTotal: number;
  message?: string;
  error?: string;
  updatedAt: string;
}

export interface PyqSettings {
  includeSolutionsPdfs: boolean;
  showQuarantinedGa: boolean;
  dailyChallengeEnabled: boolean;
  dailyChallengeAutoPin: boolean;
  dailyChallengeMinutes: number;
  dailyChallengeUntimed: boolean;
  includePartialPapers: boolean;
  customPresets: PyqTestPreset[];
}

export interface PyqOverview {
  hasIndex: boolean;
  indexedAt?: string;
  totalQuestions: number;
  keyedQuestions: number;
  uniqueSolved: number;
  totalAttempts: number;
  accuracyPct: number | null;
  fetchedPdfCount: number;
  localPdfCount: number;
  fetchedBytes: number;
  paperCount: number;
  warningCount: number;
  pendingSelfCheckCount: number;
  dailyStreak: number;
  dailyToday?: DailyChallengeRecord;
  activeBranch: GateBranchCode;
  secondaryBranch?: GateBranchCode;
}

export interface PyqStatusResponse {
  overview: PyqOverview;
  pdfs: PyqPdfSource[];
  warnings: PyqIndexWarning[];
  localDirConfigured: boolean;
  localDirExists: boolean;
  localDirPath?: string;
  fetchedDirPath: string;
  fetchProgress: PyqFetchProgress;
  answerOverrideCount: number;
  bookmarkCount: number;
  activeTests: number;
  completedTests: number;
  seriesCount: number;
  legacyGateGrindDetected: boolean;
  dmSplitNeeded: boolean;
}

export interface ChapterPyqStat {
  chapterId: string;
  subjectId: string;
  total: number;
  keyed: number;
  solved: number;
  graded: number;
  correct: number;
  accuracyPct: number | null;
  phase: 'completed' | 'completing_now' | 'upcoming';
}

export interface SubjectPyqStat {
  subjectId: string;
  total: number;
  keyed: number;
  solved: number;
  graded: number;
  correct: number;
  accuracyPct: number | null;
  unassignedCount: number;
  chapters: Record<string, ChapterPyqStat>;
}
