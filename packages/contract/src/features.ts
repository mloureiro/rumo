export const FEATURE_LABELS = {
  projects: 'projects',
  'machine-projects': 'the machine project list',
  directories: 'directories',
  'legacy-dirs': 'legacy directory conversion',
  'client-tokens': 'client tokens',
  'request-signature': 'request signatures',
  pairing: 'device pairing',
  'machine-grant': 'machine grants',
  'settings-document': 'the settings document',
  attention: 'attention notices',
  devices: 'devices',
  'board-export': 'board export',
  schedules: 'schedules',
  feeds: 'feeds',
  transcripts: 'transcripts',
  'shared-agents': 'shared agents',
  'title-rules': 'title rules',
  'link-rules': 'link rules',
  forks: 'forks',
  watches: 'watches',
  'run-inbox': 'the run inbox',
  'context-usage': 'context usage',
  'lean-task-list': 'task lists without prompts',
  'machine-presence': 'machine presence',
  'proposal-seen': 'proposal seen state',
  epics: 'epics',
  dependencies: 'task dependencies',
  'project-directories': 'project directories',
  'export-snapshot': 'account export snapshots',
  'epics-without-task': 'epics created without a task',
  'follow-up-start': 'follow-ups that start by themselves',
  'cross-project-order': 'order across projects',
  'server-note-text': 'server notes in task lists',
  'apply-polish': 'applying a polished prompt',
  'run-directory': 'the directory of each run',
  'schedule-project': 'moving a schedule to another project',
  'stopped-workers': 'stopped workers',
  'server-update': 'server updates',
  'message-note-id': 'messages that can be sent again',
  'epic-root': 'the root task of an epic',
  'run-defaults': 'default model and effort',
  engines: 'engines on tasks and machines',
} as const;

export type Feature = keyof typeof FEATURE_LABELS;

export const FEATURES = Object.freeze(
  Object.keys(FEATURE_LABELS) as Feature[],
) as readonly Feature[];

export const isFeature = (value: unknown): value is Feature =>
  typeof value === 'string' && (FEATURES as readonly string[]).includes(value);
