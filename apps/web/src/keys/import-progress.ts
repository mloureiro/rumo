import type { AccountTable } from '@rumo/contract';

export type ImportTable = Exclude<AccountTable, 'device'>;

export type ImportStage = ImportTable | 'open-questions';

export interface ImportProgressReport {
  readonly stage: ImportStage;
  readonly sent: number;
  readonly total: number;
}

const STAGE_NAMES: Readonly<Record<ImportTable, string>> = {
  project: 'projects',
  epic: 'epics',
  machine: 'machines',
  directory: 'directories',
  task: 'tasks',
  task_dependency: 'task dependencies',
  schedule: 'schedules',
  note: 'notes',
  task_pr: 'pull requests',
  transcript_run: 'transcripts',
  transcript_event: 'transcript entries',
  shared_agents: 'agents',
  link_rules: 'link rules',
  title_rules: 'title rules',
  setting: 'settings',
  legacy_dirs: 'old directory lists',
};

export const stageName = (table: ImportTable): string => STAGE_NAMES[table];

export const progressLine = ({ stage, sent, total }: ImportProgressReport): string => {
  const count = `${sent.toLocaleString('en-US')} of ${total.toLocaleString('en-US')} ${total === 1 ? 'row' : 'rows'}`;
  return stage === 'open-questions'
    ? `Restoring open questions: ${count}`
    : `Importing ${stageName(stage)}: ${count}`;
};

export const progressPercent = ({ sent, total }: ImportProgressReport): number =>
  total === 0 ? 0 : Math.min(100, Math.round((sent / total) * 100));
