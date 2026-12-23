import { realpathSync } from 'node:fs';

import {
  MAX_TASK_DEPENDENCIES,
  addTaskRoute,
  taskId,
  type TaskDraft,
  type WireTask,
} from '@rumo/contract';
import { bindings, seal } from '@rumo/sealing';

import { UsageError } from '../../errors.js';
import {
  checkedIcon,
  checkedLabels,
  checkedLane,
  checkedSize,
  parsePriority,
} from '../../domain/rules.js';
import {
  coveringDirectory,
  readLocalDirectories,
  type LocalDirectories,
  syncDirectories,
  type MachineDirectory,
} from '../../directories/index.js';
import { readNoteFile } from '../../input/note-file.js';
import type { Session } from '../../transport/session.js';
import type { Context } from '../context.js';
import { checkedProject } from './list.js';
import {
  backlogLink,
  confirm,
  fenceOf,
  fetchTask,
  newTaskId,
  resolveTask,
  session,
  taskLink,
} from './support.js';

export interface AddOptions {
  readonly title: string;
  readonly file: string;
  readonly parent?: string;
  readonly waitsFor?: readonly string[];
  readonly priority?: string;
  readonly lane?: string;
  readonly icon?: string;
  readonly label?: readonly string[];
  readonly project?: string;
  readonly here?: boolean;
  readonly json?: boolean;
}

function realOrSame(target: string): string {
  try {
    return realpathSync(target);
  } catch {
    return target;
  }
}

function proposalDirectory(
  ctx: Context,
  rows: readonly MachineDirectory[],
  local: LocalDirectories,
): MachineDirectory {
  const cwd = realOrSame(ctx.rt.cwd());
  const here = coveringDirectory(local.entries, cwd);
  const start = ctx.startDir === null ? undefined : coveringDirectory(local.entries, ctx.startDir);
  const found = here ?? start;
  const row = found === undefined ? undefined : rows.find((candidate) => candidate.id === found.id);
  if (row === undefined) {
    throw new UsageError(
      `${cwd} is not a listed directory on this machine, and neither is the directory this run started in: a proposal needs one. Run "rumo dirs add" in the directory the task belongs in, or run rumo add from a listed directory.`,
    );
  }
  return row;
}

export interface Placement {
  readonly directoryId: string | null;
  readonly projectId: string | undefined;
}

export async function place(
  ctx: Context,
  s: Session,
  options: {
    here: boolean;
    explicitProject: string | undefined;
    parent: { projectId: string; directoryId: string | null } | undefined;
    defaultProject: string | null;
  },
): Promise<Placement> {
  const fallbackProject =
    options.explicitProject ?? options.parent?.projectId ?? options.defaultProject ?? undefined;
  if (!readLocalDirectories(ctx.dirs.config).configured || !s.supports('directories')) {
    return { directoryId: null, projectId: fallbackProject };
  }
  const { local, rows } = await syncDirectories(s, { configDir: ctx.dirs.config, say: ctx.err });
  const parentDirectory = options.parent?.directoryId ?? null;
  const inherited =
    options.here || parentDirectory === null
      ? undefined
      : rows.find((row) => row.id === parentDirectory);
  const base = inherited ?? proposalDirectory(ctx, rows, local);
  const hereProject = options.here ? base.projectId : null;
  const project =
    options.explicitProject ?? hereProject ?? fallbackProject ?? base.projectId ?? undefined;
  if (project === undefined || base.projectId === null || base.projectId === project) {
    return { directoryId: base.id, projectId: project };
  }
  const inProject = rows.filter((row) => row.projectId === project);
  const pick = inProject[0];
  return { directoryId: pick?.id ?? null, projectId: project };
}

interface Added {
  readonly id: string;
  readonly status: WireTask['status'] | undefined;
  readonly waits: boolean;
}

function announce(ctx: Context, s: Session, added: Added, json: boolean): void {
  const { id, status } = added;
  const url = taskLink(s, id);
  const proposal = status === 'backlog';
  if (json) {
    ctx.out(
      JSON.stringify({ id, url, status, ...(proposal ? { backlogUrl: backlogLink(s) } : {}) }),
    );
    return;
  }
  if (status === undefined) return;
  if (proposal) {
    confirm(ctx, `proposed ${id} ${url}`);
    confirm(ctx, `It waits in Backlog for the user's Start: ${backlogLink(s)}`);
    return;
  }
  confirm(ctx, `started ${id} ${url}`);
  confirm(
    ctx,
    added.waits
      ? 'It is in Todo and starts once the tasks it waits for are done.'
      : 'It is in Todo and starts by itself.',
  );
}

export async function runAdd(ctx: Context, options: AddOptions): Promise<void> {
  const title = options.title.trim();
  if (title === '') throw new UsageError('--title needs a title');
  const priority = options.priority === undefined ? undefined : parsePriority(options.priority);
  const lane = options.lane === undefined ? undefined : checkedLane(options.lane);
  const icon = options.icon === undefined ? undefined : checkedIcon(options.icon);
  const labels = options.label === undefined ? undefined : checkedLabels(options.label);
  const requestedProject =
    options.project === undefined ? undefined : checkedProject(options.project);
  const waitsForInputs = options.waitsFor ?? [];
  if (waitsForInputs.length > MAX_TASK_DEPENDENCIES) {
    throw new UsageError(`--waits-for takes at most ${MAX_TASK_DEPENDENCIES} tasks`);
  }
  checkedSize('title', title, 'the title');
  const prompt = readNoteFile(options.file, ctx.rt.platform);
  if (prompt === '') throw new UsageError('the prompt file is empty');
  checkedSize('input', prompt, 'the prompt');

  const s = await session(ctx);
  if (requestedProject !== undefined) s.require('projects');
  if (waitsForInputs.length > 0) s.require('dependencies');
  const parent =
    options.parent === undefined ? undefined : await fetchParent(ctx, s, options.parent);
  const waitsFor: string[] = [];
  for (const input of waitsForInputs) {
    const id = await resolveTask(ctx, s, input);
    await fetchTask(s, id);
    waitsFor.push(id);
  }
  const { directoryId, projectId: project } = await place(ctx, s, {
    here: options.here === true,
    explicitProject: requestedProject,
    parent,
    defaultProject: readLocalDirectories(ctx.dirs.config).defaultProject,
  });

  let id = newTaskId();
  while (!taskId.safeParse(id).success) id = newTaskId();
  const draft: TaskDraft = {
    id,
    title: await seal(s.keys, bindings.title({ task: id }), title),
    input: await seal(
      s.keys,
      bindings.input({
        origin: { task: id },
        creator: 'agent',
        forkOf: null,
        agent: null,
        directoryId,
      }),
      prompt,
    ),
    createdBy: 'agent',
    machine: s.machine,
    ...(parent === undefined ? {} : { parentId: parent.id }),
    ...(waitsFor.length === 0 ? {} : { waitsFor }),
    ...(priority === undefined ? {} : { priority }),
    ...(lane === undefined ? {} : { lane }),
    ...(project === undefined ? {} : { projectId: project }),
    ...(directoryId === null ? {} : { directoryId }),
    ...(icon === undefined ? {} : { icon: await seal(s.keys, bindings.icon({ task: id }), icon) }),
    ...(labels === undefined || labels.length === 0
      ? {}
      : { labels: await seal(s.keys, bindings.labels({ task: id }), JSON.stringify(labels)) }),
  };
  const proof =
    parent !== undefined && s.supports('follow-up-start') ? fenceOf(ctx, parent.id) : {};
  const answer = await s.command(addTaskRoute, { ...draft, ...proof });
  announce(
    ctx,
    s,
    { id, status: answer?.task.status, waits: waitsFor.length > 0 },
    options.json === true,
  );
}

async function fetchParent(
  ctx: Context,
  s: Session,
  input: string,
): Promise<{ id: string; projectId: string; directoryId: string | null }> {
  const id = await resolveTask(ctx, s, input);
  const { wire } = await fetchTask(s, id);
  return { id, projectId: wire.projectId, directoryId: wire.directoryId };
}
