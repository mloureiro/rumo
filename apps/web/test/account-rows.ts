const AT = '2026-11-25T10:00:00.000Z';
const SEALED = 'abe1.Ymn-iyFdLkBxtDTNPwhDo0fxh9VYZBLxTKJTpjBOPAoAr7WEe3rDpTCh_YHhOweRNW1WNw';

export const PROJECT_ID = '11111111-1111-4111-8111-111111111111';
export const EPIC_ID = '22222222-2222-4222-8222-222222222222';
export const DIRECTORY_ID = '33333333-3333-4333-8333-333333333333';

export type AccountRowTable =
  'project' | 'epic' | 'machine' | 'directory' | 'task' | 'task_dependency';

const project = {
  id: PROJECT_ID,
  name: null,
  icon: null,
  position: 0,
  isDefault: true,
  archivedAt: null,
  createdAt: AT,
  updatedAt: AT,
};

const epic = {
  id: EPIC_ID,
  projectId: PROJECT_ID,
  name: SEALED,
  icon: null,
  closedAt: null,
  createdAt: AT,
  updatedAt: AT,
};

const machine = {
  name: 'laptop',
  tokenHash: 'a'.repeat(64),
  createdAt: AT,
  lastSeenAt: null,
  revokedAt: null,
  clientVersion: null,
  grant: false,
  catalog: null,
  catalogIndex: null,
  catalogUpdatedAt: null,
  usage: null,
  usageIndex: null,
  usageUpdatedAt: null,
  feeds: null,
  feedsIndex: null,
  feedsUpdatedAt: null,
};

const directory = {
  id: DIRECTORY_ID,
  machineName: 'laptop',
  projectId: PROJECT_ID,
  path: SEALED,
  repo: null,
  createdAt: AT,
};

const task = (id: string, epicId: string | null) => ({
  id,
  title: SEALED,
  input: SEALED,
  status: 'todo',
  priority: 'normal',
  model: null,
  effort: null,
  requestedLane: null,
  autoDone: false,
  movedBy: null,
  position: 1,
  closed: false,
  closedAt: null,
  machine: null,
  sessionId: null,
  projectId: PROJECT_ID,
  directoryId: null,
  legacyDirectory: null,
  legacyHomeWorkdir: null,
  agent: null,
  icon: null,
  labels: null,
  watches: null,
  watchStops: [],
  prState: null,
  next: 'fresh',
  lane: null,
  borrowed: false,
  lastActiveAt: null,
  pausedAt: null,
  notBefore: null,
  wakeAt: null,
  waitCheck: false,
  wokenAt: null,
  head: null,
  openQuestionNoteId: null,
  dedupeKey: null,
  parentId: null,
  createdBy: 'user',
  scheduleId: null,
  forkOf: null,
  occurrenceFinishedAt: null,
  proposed: false,
  epicId,
  createdAt: AT,
  updatedAt: AT,
});

const dependency = { taskId: 'task-b', blockerId: 'task-a', createdAt: AT };

const ROWS: Readonly<Record<AccountRowTable, Record<string, unknown>>> = {
  project,
  epic,
  machine,
  directory,
  task: task('task-a', EPIC_ID),
  task_dependency: dependency,
};

export const taskRecord = (
  id: string,
  overrides: Readonly<Record<string, unknown>> = {},
  owner = 'owner',
) => ({
  owner,
  table: 'task',
  row: { ...task(id, EPIC_ID), ...overrides },
});

export const noteRecord = (
  id: string,
  taskId: string,
  owner = 'owner',
  questionNoteId: string | null = null,
) => ({
  owner,
  table: 'note',
  row: {
    id,
    taskId,
    author: 'agent',
    kind: 'question',
    body: SEALED,
    preview: null,
    suggestion: null,
    questions: null,
    answers: null,
    questionNoteId,
    by: null,
    viaMachine: null,
    queued: false,
    deliveredAt: null,
    createdAt: AT,
  },
});

export const scheduleRecord = (id: string, afterScheduleId: string | null, owner = 'owner') => ({
  owner,
  table: 'schedule',
  row: {
    id,
    title: SEALED,
    input: SEALED,
    priority: 'normal',
    model: null,
    effort: null,
    requestedLane: null,
    autoDone: false,
    machine: null,
    projectId: PROJECT_ID,
    directoryId: null,
    legacyDirectory: null,
    agent: null,
    icon: null,
    labels: null,
    everyMs: afterScheduleId === null ? 3_600_000 : null,
    cron: null,
    moreCrons: [],
    timezone: null,
    afterScheduleId,
    afterDelayMs: afterScheduleId === null ? null : 0,
    maxConcurrent: null,
    anchorAt: AT,
    lastOccurrenceAt: null,
    remaining: null,
    until: null,
    pausedAt: null,
    endedAt: null,
    occurrenceTaskId: null,
    createdAt: AT,
  },
});

export const accountRecord = (table: AccountRowTable, owner = 'owner') => ({
  owner,
  table,
  row: ROWS[table],
});
