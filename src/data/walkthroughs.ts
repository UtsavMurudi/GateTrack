export type WalkthroughTab =
  | 'dashboard'
  | 'curriculum'
  | 'timetable'
  | 'pyq'
  | 'revision'
  | 'ticktick'
  | 'settings';

export type WalkthroughCategory =
  | 'Getting Started'
  | 'Daily Workflow'
  | 'Curriculum'
  | 'Practice & Revision'
  | 'Integrations & System';

export interface WalkthroughStep {
  id: string;
  tab: WalkthroughTab;
  target: string; // matches data-tour="<target>"
  title: string;
  description: string;
  action?: string; // concrete day-to-day verb step
  tip?: string;
  emptyNote?: string; // shown gracefully if target is hidden on an empty workspace
  expandGoalPlanner?: boolean; // auto-expand Goal Planner on Timetable
}

export interface WalkthroughItem {
  id: string;
  title: string;
  summary: string;
  category: WalkthroughCategory;
  tab: WalkthroughTab;
  durationLabel: string;
  keywords: string[];
  steps: WalkthroughStep[];
}

export const WALKTHROUGH_CATEGORIES: ReadonlyArray<WalkthroughCategory> = [
  'Getting Started',
  'Daily Workflow',
  'Curriculum',
  'Practice & Revision',
  'Integrations & System',
];

export const WALKTHROUGHS: ReadonlyArray<WalkthroughItem> = [
  {
    id: 'shell-nav',
    title: 'Navigation, Countdown & Top Bar',
    summary: 'Sidebar rail, exam countdown pill, theme switching, persistent stopwatch, and sync alerts.',
    category: 'Getting Started',
    tab: 'dashboard',
    durationLabel: '~45 sec',
    keywords: ['sidebar', 'collapse', 'countdown', 'theme', 'dark', 'light', 'auto', 'stopwatch', 'sync', 'guide'],
    steps: [
      {
        id: 'shell-countdown',
        tab: 'dashboard',
        target: 'rail-countdown',
        title: 'Live Exam Countdown & Phase',
        description: 'Tracks exact days remaining until your target GATE date and automatically shifts prep phase (Foundation, Deep PYQ Grind, Mock & Revision, Exam Sprint).',
        tip: 'Change the exam date anytime under Settings → Exam Target & Capacity.',
      },
      {
        id: 'shell-nav-list',
        tab: 'dashboard',
        target: 'rail-nav',
        title: 'Workspace Navigation & Collapse',
        description: 'Jump between Dashboard, Curriculum & DPPs, Timetable, PYQ Grind, Revision Queue, TickTick Effort, and Settings. Use the collapse icon in the top-left corner for a wider focus bay.',
        action: 'Click any item to switch views instantly; your active tab stays saved in the URL hash.',
      },
      {
        id: 'shell-theme',
        tab: 'dashboard',
        target: 'topbar-theme',
        title: 'Auto / Day / Night Theme Switch',
        description: 'Switches cleanly between dark obsidian mode, crisp paper-white day mode, or OS auto-tracking with full steel-blue contrast parity.',
        action: 'Click Day or Night anytime — preference persists locally and on the server.',
      },
      {
        id: 'shell-sync',
        tab: 'dashboard',
        target: 'topbar-sync',
        title: 'Sync Button & Persistent Stopwatch',
        description: 'Opens Paste Text / JSON / Preview sync. When a background userscript preview arrives, an amber count badge lights up here. While a Focus timer is running or paused, a compact capsule sits right beside it.',
        action: 'Click Sync to import PYQ ratios or preview incoming GATE Grind scans.',
      },
      {
        id: 'shell-guide',
        tab: 'dashboard',
        target: 'topbar-guide',
        title: 'Replayable Walkthrough Guide',
        description: 'Open this Guide hub from any screen to replay any feature walkthrough or track what you have already explored.',
      },
    ],
  },
  {
    id: 'dashboard-overview',
    title: 'Dashboard, Heatmap & Momentum',
    summary: 'Readiness rings, corkboard sprint launchers, earned-foil activity graph, and Next Wins.',
    category: 'Getting Started',
    tab: 'dashboard',
    durationLabel: '~1 min',
    keywords: ['dashboard', 'rings', 'mastery', 'effort', 'corkboard', 'heatmap', 'earned foil', 'done today', 'next wins'],
    steps: [
      {
        id: 'dash-hero',
        tab: 'dashboard',
        target: 'dash-hero',
        title: 'Phase Blueprint & Pop Action',
        description: 'Summarizes overall mastery, blocks left today, and due revisions — paired with a phase-aware primary action button.',
      },
      {
        id: 'dash-today',
        tab: 'dashboard',
        target: 'dash-today-ring',
        title: "Today's Execution Ring",
        description: 'Shows completed vs total scheduled blocks, pace factor, and the next pending block. Click anywhere on the card to jump straight into Timetable.',
      },
      {
        id: 'dash-effort',
        tab: 'dashboard',
        target: 'dash-effort-ring',
        title: 'Daily Focus Effort Ring',
        description: 'Displays TickTick Stopwatch effort against your daily quota. Effort stays strictly separate from lecture speed so raw time never skews timetable pace.',
      },
      {
        id: 'dash-mastery',
        tab: 'dashboard',
        target: 'dash-mastery-ring',
        title: 'Subject Mastery Rings (40/20/40)',
        description: 'Highlights your active subjects using weighted Lectures, DPPs, and PYQ completion (plus accuracy when synced). Customize weights in Settings.',
      },
      {
        id: 'dash-corkboard',
        tab: 'dashboard',
        target: 'dash-corkboard',
        title: 'Corkboard Quick-Sprint Launchers',
        description: 'Three pinned shortcuts to jump straight into Today’s Queue, Revision Sprint, or PYQ Grind with live pending counts.',
      },
      {
        id: 'dash-heatmap',
        tab: 'dashboard',
        target: 'dash-heatmap',
        title: 'Earned-Foil Activity Heatmap',
        description: 'Full-year contribution graph with Base and +1 to +5+ overachievement tiers, plus hatched penalty tiles if planned blocks were missed on a past or closed day.',
        action: 'Click any tile to inspect that exact day’s lectures, DPPs, PYQs, revisions, and stopwatch minutes.',
        emptyNote: 'Appears once bootstrap activity data loads.',
      },
      {
        id: 'dash-wins',
        tab: 'dashboard',
        target: 'dash-wins',
        title: 'Done Today & Next Nearest Wins',
        description: 'No-guilt momentum tracker listing every win completed today alongside the closest chapters or PYQ milestones ready to finish next.',
        emptyNote: 'Add a subject or complete a block to populate Next Nearest Wins.',
      },
    ],
  },
  {
    id: 'timetable-setup',
    title: 'Setting Up Timetable & Goal Planner',
    summary: 'Pick active subjects, deadlines, daily hours, goal modes, and recalculate future days.',
    category: 'Daily Workflow',
    tab: 'timetable',
    durationLabel: '~1 min',
    keywords: ['timetable', 'goal planner', 'active subjects', 'deadline', 'hours per day', 'finish syllabus', 'recalc', 'rebuild', 'ewma', 'capacity'],
    steps: [
      {
        id: 'tt-pace',
        tab: 'timetable',
        target: 'tt-pace-pill',
        title: 'Live EWMA Pace Factor',
        description: 'Shows your smoothed actual÷planned speed multiplier (α = 0.35, clamped 0.40×–2.50×). Hover the info icon to see the exact formula used to size future days realistically.',
      },
      {
        id: 'tt-goal-strip',
        tab: 'timetable',
        target: 'tt-goal-strip',
        title: 'Goal Summary Strip',
        description: 'Displays whether you are On Track, Tight, or Behind, your daily capacity cap, active subject count, and projected finish date. Click Configure Goal to expand the full planner.',
      },
      {
        id: 'tt-goal-panel',
        tab: 'timetable',
        target: 'tt-goal-panel',
        title: 'Goal Modes, Capacity & Active Subjects',
        description: 'Switch between Daily Hours, Finish Active, and Finish Syllabus. Add or remove active subjects, set per-subject deadlines, toggle DPPs/PYQs/Revisions, and adjust weekday/weekend capacity sliders.',
        action: 'Keep 2–4 active subjects at a time so Today’s queue stays focused and achievable.',
        expandGoalPlanner: true,
      },
      {
        id: 'tt-recalc',
        tab: 'timetable',
        target: 'tt-recalc-btn',
        title: 'Recalc Future Only',
        description: 'Re-packs ONLY tomorrow and later dates while keeping Today frozen so your active checklist never shifts unexpectedly mid-study.',
        tip: 'Inside Goal Planner, "Rebuild Today" refreshes unlocked pending items while preserving completed and pinned blocks.',
      },
    ],
  },
  {
    id: 'timetable-daily',
    title: 'Daily Timetable: Focus, Add, Lock & Defer',
    summary: 'Check off blocks, run the Focus stopwatch drawer, manually add items, lock/pin, defer, or undo.',
    category: 'Daily Workflow',
    tab: 'timetable',
    durationLabel: '~1.5 min',
    keywords: ['focus', 'stopwatch', 'drawer', 'add item', 'lock', 'pin', 'defer', 'remove', 'undo', 'future days', 'today', 'check off'],
    steps: [
      {
        id: 'tt-today-card',
        tab: 'timetable',
        target: 'tt-today-card',
        title: "Today's Frozen Study Queue",
        description: 'Shows whole blocks only (lectures are never split across days) interleaved across your active subjects, with chapter-linked DPPs gated behind their chapter lectures.',
        action: 'Check off blocks as you finish. Completing a chapter’s final lecture auto-enrolls it into your Revision Queue.',
      },
      {
        id: 'tt-add-item',
        tab: 'timetable',
        target: 'tt-add-item-btn',
        title: 'Add Item Manually (+ Add Item)',
        description: 'Opens the block picker to manually schedule any lecture, DPP, or due revision onto Today (or any upcoming day — even a closed day!).',
        action: 'Click Add Item, filter by Lectures / DPPs / Revisions, search, and click + Add.',
      },
      {
        id: 'tt-focus-action',
        tab: 'timetable',
        target: 'tt-focus-btn',
        title: 'Focus Drawer & Persistent Stopwatch',
        description: 'Starts a live stopwatch drawer for the active block. You can close the drawer or switch tabs — the running/paused timer stays pinned in the top bar. Marking complete saves actual minutes straight back to Curriculum.',
        emptyNote: 'Pick active subjects or click Add Item on Today to see the Focus button on a pending block.',
      },
      {
        id: 'tt-block-controls',
        tab: 'timetable',
        target: 'tt-today-card',
        title: 'Lock, Defer, Expand & Remove (with Undo)',
        description: 'Each row lets you expand Details (planned vs pace-adj vs actual), Lock/Pin so rebuilds keep it in place, Defer it to tomorrow, or Remove it with an instant Undo toast.',
        tip: 'For revision blocks, clicking the checkbox opens inline Low / Med / High confidence grading synced directly with FSRS.',
      },
      {
        id: 'tt-future',
        tab: 'timetable',
        target: 'tt-future-section',
        title: 'Upcoming Days (3d / 7d / 14d)',
        description: 'Preview load bars across the next 3, 7, or 14 days. Collapse noisy cards, add items directly to a future date, lock must-do blocks, or start a future block early with Focus.',
      },
    ],
  },
  {
    id: 'timetable-close-day',
    title: 'Closing the Day & Undo Close',
    summary: 'End-of-day rollover, EWMA pace update, per-block actual overrides, reopen, and Closed Days Log.',
    category: 'Daily Workflow',
    tab: 'timetable',
    durationLabel: '~1 min',
    keywords: ['close day', 'rollover', 'ewma', 'pace update', 'actual minutes', 'undo close', 'reopen', 'closed days log'],
    steps: [
      {
        id: 'cd-button',
        tab: 'timetable',
        target: 'tt-close-day-btn',
        title: 'Close Day & Update Pace',
        description: 'Opens the End-of-Day Rollover dialog showing completed vs unfinished blocks, total actual minutes (or per-block overrides), and a live preview of your new EWMA pace factor.',
        action: 'Click Close Day at the end of your study session to roll unfinished blocks smoothly forward without overloading tomorrow.',
      },
      {
        id: 'cd-overrides',
        tab: 'timetable',
        target: 'tt-close-day-btn',
        title: 'Overrides, Re-close & Post-Close Adds',
        description: 'Unfinished blocks never log fake actual minutes. Already closed today? You can click "Day Closed · Re-close" to adjust totals, or add extra locked items to today via "+ Add Item".',
        tip: 'Made a mistake? Click "Undo Close" in the green closed-day banner to reopen today and restore your exact prior EWMA pace.',
      },
      {
        id: 'cd-log',
        tab: 'timetable',
        target: 'tt-closed-log',
        title: 'Closed Days Log & Pace Trend',
        description: 'After closing at least one day, the EWMA Pace Trend sparkline and table appear here showing planned vs actual minutes, daily factor, EWMA after, completed blocks, and rolled-over blocks.',
        emptyNote: 'The Closed Days Log appears after you close your first day (or load the Demo Workspace).',
      },
    ],
  },
  {
    id: 'curriculum-subjects',
    title: 'Managing Subjects & Batch / Khazana',
    summary: 'Add/delete subjects, instant switching, progress declutter chips, and Batch vs Khazana labels.',
    category: 'Curriculum',
    tab: 'curriculum',
    durationLabel: '~1 min',
    keywords: ['subject', 'add subject', 'delete subject', 'batch', 'khazana', 'faculty', 'source url', 'show progress', 'pending only'],
    steps: [
      {
        id: 'curr-controls',
        tab: 'curriculum',
        target: 'curr-header-controls',
        title: 'Declutter & Focus Controls',
        description: 'Toggle "Show progress" off for a calmer topic tree, or toggle "Pending only" to hide already-finished lectures and DPPs while studying.',
      },
      {
        id: 'curr-blueprint',
        tab: 'curriculum',
        target: 'curr-blueprint',
        title: 'Blueprint Mastery Overview',
        description: 'Summarizes overall mastery plus individual bars for Lectures, Subject DPPs, and PYQs for the currently selected subject.',
      },
      {
        id: 'curr-rail',
        tab: 'curriculum',
        target: 'curr-subject-rail',
        title: 'Subject Rail & Add Subject',
        description: 'Active subjects float to the top. Switching subjects is instant with zero interruptions. Use the form at the bottom to add a new custom subject name and short code.',
        action: 'Add any custom branch or extra subject directly here (or run Sync Preview).',
      },
      {
        id: 'curr-header',
        tab: 'curriculum',
        target: 'curr-subject-header',
        title: 'Subject Telemetry & Safe Delete',
        description: 'View mastery rings, checkpoint count, Khazana status badge, and pinned saved lists. Deleting a subject opens a confirmation modal and cleans up linked blocks/revisions safely.',
        emptyNote: 'Add or select a subject on the left to inspect its telemetry and source panel.',
      },
      {
        id: 'curr-source',
        tab: 'curriculum',
        target: 'curr-source-panel',
        title: 'Current Batch vs Khazana Labels',
        description: 'Switch a subject between Current Batch and Khazana and edit Faculty / Teacher, Program label, and optional URL. Switching labels never deletes chapters, lectures, or progress.',
        action: 'Edit fields and click Save Source to persist your exact study source.',
        emptyNote: 'Select a subject to configure its Batch/Khazana metadata.',
      },
    ],
  },
  {
    id: 'curriculum-lectures',
    title: 'Editing Chapters, Lectures & Length',
    summary: 'Add/edit/delete chapters & lectures, change planned lecture length, log actual minutes, and rebalance hours.',
    category: 'Curriculum',
    tab: 'curriculum',
    durationLabel: '~1.5 min',
    keywords: ['chapter', 'edit chapter', 'rename chapter', 'lecture', 'edit lecture', 'lecture length', 'duration', 'actual minutes', 'target hours', 'rebalance', 'filter'],
    steps: [
      {
        id: 'lec-chapters',
        tab: 'curriculum',
        target: 'curr-chapters-card',
        title: 'Chapters, Filter & Expand / Collapse All',
        description: 'Filter chapters or lectures instantaneously, add new chapters, and toggle Expand/Collapse All to navigate large syllabi comfortably.',
        action: 'Click the pencil icon on any chapter row to rename it, or the trash icon to delete with confirmation.',
        emptyNote: 'Select a subject to view and edit its chapters and lectures.',
      },
      {
        id: 'lec-add-chapter',
        tab: 'curriculum',
        target: 'curr-add-chapter',
        title: 'Adding New Chapters',
        description: 'Type a chapter title and submit to append it to the current subject. New chapters also attach cleanly to your first plan section when sections exist.',
        emptyNote: 'Select a subject first to add chapters.',
      },
      {
        id: 'lec-edit',
        tab: 'curriculum',
        target: 'curr-chapters-card',
        title: 'Editing Lectures & Lecture Length',
        description: 'Expand any chapter to add lectures or click the pencil icon on a lecture to edit its title, planned duration (lecture length in minutes), reference date, and notes.',
        tip: 'Changing a lecture’s planned duration automatically marks it as a manual override so future imports preserve your custom length and recalculate future timetable days.',
        emptyNote: 'Select a subject with chapters to edit individual lectures.',
      },
      {
        id: 'lec-actual',
        tab: 'curriculum',
        target: 'curr-chapters-card',
        title: 'Logging Actual Minutes & Completion Sync',
        description: 'Check off a lecture or type actual minutes right inline — both values mirror bidirectionally onto matching unclosed Timetable blocks. Checking off the final lecture in a chapter auto-adds it to Revision Queue.',
      },
      {
        id: 'lec-target-hours',
        tab: 'curriculum',
        target: 'curr-target-hours',
        title: 'Plan Sections & Rebalance Durations',
        description: 'Edit target hours per section and click Save Hours. Clicking Rebalance Durations evenly distributes target minutes across INCOMPLETE lectures only — completed lectures stay untouched.',
        emptyNote: 'Shown for subjects that have imported or configured plan sections (e.g., GATE CS/IT template subjects).',
      },
    ],
  },
  {
    id: 'curriculum-dpps-tests',
    title: 'Managing DPPs & Planned Tests',
    summary: 'Add/edit/complete subject DPPs with actual minutes and manage planner tests separately from mocks.',
    category: 'Curriculum',
    tab: 'curriculum',
    durationLabel: '~45 sec',
    keywords: ['dpp', 'edit dpp', 'actual minutes', 'planned test', 'weekly test', 'full syllabus test'],
    steps: [
      {
        id: 'dpp-panel',
        tab: 'curriculum',
        target: 'curr-dpps-panel',
        title: 'Subject DPPs (CRUD + Actual Time)',
        description: 'Add DPPs with title, chapter tag, estimated minutes, question count, reference date, and syllabus. Edit any DPP inline, check it off, or save actual minutes (mirrors cleanly with Timetable).',
        emptyNote: 'Select a subject to manage its DPPs.',
      },
      {
        id: 'tests-panel',
        tab: 'curriculum',
        target: 'curr-tests-panel',
        title: 'Planned Tests (Sync-Safe)',
        description: 'Track weekly, full-syllabus, and custom planner tests with reference dates and syllabus scope. Planned tests live separately from GATE Grind snapshots so syncing mocks never erases them.',
        emptyNote: 'Select a subject to add or edit planned tests.',
      },
    ],
  },
  {
    id: 'pyq-grind',
    title: 'PYQ Grind, Aptitude & Saved Lists',
    summary: 'Quick +1/+5/+10 logging, editable targets, GATE Grind sync, aptitude card, and list pass rules.',
    category: 'Practice & Revision',
    tab: 'pyq',
    durationLabel: '~1 min',
    keywords: ['pyq', 'quick log', 'target', 'accuracy', 'aptitude', 'saved lists', 'gate grind', 'paste csv', 'import json'],
    steps: [
      {
        id: 'pyq-controls',
        tab: 'pyq',
        target: 'pyq-header-controls',
        title: 'PYQ Filters & Sync Options',
        description: 'Toggle Show progress or Incomplete only, trigger one-click Sync Now (if your pyq_ key is saved in Settings), open Paste Text / CSV, or Import JSON from the userscript/bookmarklet.',
      },
      {
        id: 'pyq-summary',
        tab: 'pyq',
        target: 'pyq-summary',
        title: 'Overall PYQ Progress & Timestamp',
        description: 'Tracks total solved vs target across all subjects, remaining count, and last sync timestamp. Default mastery blends PYQ volume with accuracy.',
      },
      {
        id: 'pyq-aptitude',
        tab: 'pyq',
        target: 'pyq-aptitude',
        title: 'Aptitude Readiness (When Synced)',
        description: 'Shows your daily aptitude challenge status, concept topics completed, and timed tests taken from GATE Grind.',
        emptyNote: 'Appears once GATE Grind aptitude data is synced.',
      },
      {
        id: 'pyq-subjects',
        tab: 'pyq',
        target: 'pyq-subjects-grid',
        title: 'Quick +1 / +5 / +10 Logging & Targets',
        description: 'Log solved PYQs rapidly after every practice session, edit per-subject PYQ targets, and monitor accuracy (ACC), checkpoints (CP), and linked mock test counts.',
        emptyNote: 'Load subjects to start logging PYQs per subject.',
      },
      {
        id: 'pyq-lists',
        tab: 'pyq',
        target: 'pyq-lists',
        title: 'Saved Lists & Pass Rules',
        description: 'Pin synced GATE Grind saved lists to a subject and choose when they surface inside Revision Queue (All passes, 2nd+ pass, or 3rd+ pass). Your pins survive future rescans.',
        emptyNote: 'Appears once you sync saved lists from GATE Grind.',
      },
    ],
  },
  {
    id: 'analysis-workbench',
    title: 'Mistake Notebook, Post-Mortems & War Sheet',
    summary: 'F/C/S/T error notebook, mock post-mortems, 3-pass PYQ tracker, calibration, and printable War Sheet.',
    category: 'Practice & Revision',
    tab: 'pyq',
    durationLabel: '~1 min',
    keywords: ['mistake', 'notebook', 'f/c/s/t', 'formula', 'concept', 'silly', 'time-trap', 'post-mortem', 'mock', '3-pass', 'calibration', 'war sheet'],
    steps: [
      {
        id: 'an-workbench',
        tab: 'pyq',
        target: 'pyq-analysis',
        title: 'F/C/S/T Mistake Notebook',
        description: 'Log every trap into Formula (F), Concept (C), Silly (S), or Time-Trap (T) with a concrete pre-submit fix rule. Filter by "Pre-Mock S+T" right before any full mock to eliminate careless loss.',
        emptyNote: 'Add at least one subject to unlock the Error Notebook & Post-Mortem Workbench.',
      },
      {
        id: 'an-postmortems',
        tab: 'pyq',
        target: 'pyq-analysis',
        title: 'Mock Post-Mortems & Promotion',
        description: 'Switch to the Post-Mortems tab to sync test attempts, enrich wrong/unattempted questions, log lucky-slow guesses, and automatically promote items into your Mistake Notebook.',
      },
      {
        id: 'an-passes',
        tab: 'pyq',
        target: 'pyq-analysis',
        title: '3-Pass PYQ & Calibration Tabs',
        description: 'Track Pass 1 (Learn) → Pass 2 (Hard/wrong re-solve) → Pass 3 (Timed simulation) per subject, and check Confidence-vs-Accuracy Calibration to spot overconfident or underconfident subjects.',
        tip: 'Click Final War Sheet in the workbench header (or Revision Queue) for a printable pre-exam summary sheet.',
      },
    ],
  },
  {
    id: 'revision-queue',
    title: 'Revision Queue (FSRS-5/6)',
    summary: 'Adaptive DSR ratings, date editing, history dates, interleaved drills, and Sheets export.',
    category: 'Practice & Revision',
    tab: 'revision',
    durationLabel: '~1.5 min',
    keywords: ['revision', 'fsrs', 'spaced repetition', 'low', 'medium', 'high', 'lapse repair', 'completed date', 'history date', 'export csv', 'tsv', 'interleaved drill'],
    steps: [
      {
        id: 'rev-controls',
        tab: 'revision',
        target: 'rev-header-controls',
        title: 'Exports, War Sheet & Interleaved Drill',
        description: 'Export your entire revision queue as CSV or TSV (Google Sheets ready), open the printable Final War Sheet, or generate a 15-Q Interleaved Drill mixing distinct subjects.',
      },
      {
        id: 'rev-insights',
        tab: 'revision',
        target: 'rev-insights',
        title: 'FSRS-5/6 Retention Insights',
        description: 'Displays live counts of due, overdue, and high-confidence chapters. Low triggers Lapse Repair (short interval + prereq reminder), Medium = Hard, High = Good.',
      },
      {
        id: 'rev-active',
        tab: 'revision',
        target: 'rev-active-card',
        title: 'Active Revision Grading Card',
        description: 'Shows the single highest-urgency due chapter with retrievability (R%), stability (S days), difficulty (D), recommended method, and matching saved lists for this pass.',
        action: 'Grade Low, Med, or press the Pop Yellow High button to schedule the next optimal FSRS review.',
        emptyNote: 'Appears when at least one chapter in your Revision Queue is due.',
      },
      {
        id: 'rev-list',
        tab: 'revision',
        target: 'rev-queue-list',
        title: 'Search, Filters & Inline Date Editing',
        description: 'Filter All / Due / Overdue or search chapters. Expand any row to edit Completed Date, Last Revised Date, Custom Review Date, or individual Revision History dates — plus delete with instant Undo.',
      },
      {
        id: 'rev-add',
        tab: 'revision',
        target: 'rev-add-form',
        title: 'Manually Add Any Chapter',
        description: 'Chapters enroll automatically when you finish their last lecture, or add any topic manually here with a custom original completion date and starting confidence.',
      },
    ],
  },
  {
    id: 'ticktick-effort',
    title: 'TickTick Effort Telemetry & Aliases',
    summary: 'Stopwatch-only session sync, daily quota slider, subject breakdown, and one-click +Alias rules.',
    category: 'Integrations & System',
    tab: 'ticktick',
    durationLabel: '~45 sec',
    keywords: ['ticktick', 'stopwatch', 'effort ring', 'quota', 'alias', 'unassigned', 'assign subject', 'refresh'],
    steps: [
      {
        id: 'tt-hero',
        tab: 'ticktick',
        target: 'tt-effort-hero',
        title: 'Daily Quota Ring & Stopwatch Sync',
        description: 'Pick any date and hit Refresh to pull Stopwatch focus sessions (saved locally in cache for offline viewing). Adjust the independent Daily Effort Quota slider right underneath.',
      },
      {
        id: 'tt-subjects',
        tab: 'ticktick',
        target: 'tt-effort-subjects',
        title: 'Effort by Subject & Unassigned Total',
        description: 'Shows how many minutes mapped cleanly to each subject while still counting unassigned sessions inside Total Effort so zero real study time is lost.',
      },
      {
        id: 'tt-sessions',
        tab: 'ticktick',
        target: 'tt-effort-sessions',
        title: 'Assign Sessions & +Alias Auto-Matching',
        description: 'Use the dropdown to map any unassigned session to a subject, then click +Alias to save a reusable rule (like [OS] or #DBMS) that auto-matches future sessions automatically.',
      },
    ],
  },
  {
    id: 'settings-system',
    title: 'Settings, Sync, Backups & Diagnostics',
    summary: 'Setup replay, FSRS retention, mastery weights, .env tokens, userscript, GFS backups & self-test.',
    category: 'Integrations & System',
    tab: 'settings',
    durationLabel: '~1 min',
    keywords: ['settings', 'setup wizard', 'backup', 'export json', 'restore', 'verify', 'fsrs retention', 'weights', 'token', 'userscript', 'canary', 'wipe', 'demo', 'diagnostics'],
    steps: [
      {
        id: 'set-snapshot',
        tab: 'settings',
        target: 'set-snapshot-card',
        title: 'Setup Wizard, Quick Backup & Export',
        description: 'Replay the First-Time Setup Wizard anytime, create an instant server snapshot in server/data/backups/, or export a portable JSON backup to your own drive.',
      },
      {
        id: 'set-target',
        tab: 'settings',
        target: 'set-target-card',
        title: 'Exam Date, Capacity & FSRS Retention',
        description: 'Update exam date, local timezone offset, weekday/weekend capacity, independent daily effort quota, and FSRS-5/6 Desired Retention (85% fewer reviews → 94% dense sprint).',
      },
      {
        id: 'set-weights',
        tab: 'settings',
        target: 'set-weights-card',
        title: 'Mastery Weights & TickTick Token',
        description: 'Tune Lectures / DPPs / PYQs weights (auto-normalizes zero buckets) and save your TickTick Personal API token securely into server/.env (never returned to the browser).',
      },
      {
        id: 'set-gg',
        tab: 'settings',
        target: 'set-gg-sync-card',
        title: 'GATE Grind Direct Sync, Userscript & Canary',
        description: 'Save your pyq_... key for one-click direct syncing, install the permanent Violentmonkey/Tampermonkey userscript, toggle auto-apply, check schema canary health, and rollback any sync audit entry.',
      },
      {
        id: 'set-backups',
        tab: 'settings',
        target: 'set-backups-card',
        title: 'GFS Backups, Diagnostics, Demo & Wipe',
        description: 'Rolling fsync GFS backup rotation (5 recent + 7d / 4w / 12m), one-click Verify self-test, orphan diagnostics, JSON restore, Load Demo Workspace, and confirmed Wipe Workspace.',
      },
    ],
  },
];

export const WALKTHROUGH_STORAGE_KEY = 'gcc-walkthroughs-done-v1';

export function readCompletedWalkthroughs(): Set<string> {
  try {
    const raw = window.localStorage.getItem(WALKTHROUGH_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((x): x is string => typeof x === 'string'));
  } catch {
    return new Set();
  }
}

export function writeCompletedWalkthroughs(ids: Set<string>): void {
  try {
    window.localStorage.setItem(WALKTHROUGH_STORAGE_KEY, JSON.stringify([...ids]));
  } catch {
    // ignore storage errors
  }
}
