import { realpathSync } from 'node:fs';

import {
  MAX_TASK_DEPENDENCIES,
  addTaskRoute,
  sameEngine,
  taskId,
  type TaskDraft,
  type WireTask,
} from '@rumo/contract';
import { bindings, seal } from '@rumo/sealing';

import { localAgents } from '../../agents/shared.js';
import { CliError, UsageError } from '../../errors.js';
import {
  checkedEngine,
  checkedIcon,
  checkedLabels,
  checkedLane,
  checkedSize,
  parsePriority,
} from '../../domain/rules.js';
import { localTime } from '../../domain/time.js';
import {
  coveringDirectory,
  readLocalDirectories,
  type LocalDirectories,
  syncDirectories,
  type MachineDirectory,
} from '../../directories/index.js';
import { readNoteFile } from '../../input/note-file.js';
import type { Session } from '../../transport/session.js';
import { runEngineValue } from '../../worker/engines/registry.js';
import type { Context } from '../context.js';
import { attemptOnce, isUnanswered, type AttemptKind } from './attempt.js';
import { noteMissingEngine } from './engine.js';
import { checkedProject } from './list.js';
import type { OpenTask } from './open.js';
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
  readonly engine?: string;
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

function drawTaskId(): string {
  let id = newTaskId();
  while (!taskId.safeParse(id).success) id = newTaskId();
  return id;
}

const ADD_ATTEMPTS: AttemptKind = {
  folder: 'add-attempts',
  newId: drawTaskId,
  isId: (value): value is string => taskId.safeParse(value).success,
  repeats: (at) =>
    `rumo: the same task got no answer at ${localTime(new Date(at))}, so this repeats that one and it is added once`,
};

interface Card {
  readonly title: string;
  readonly prompt: string;
  readonly parentId: string | undefined;
  readonly waitsFor: readonly string[];
  readonly priority: TaskDraft['priority'];
  readonly lane: string | undefined;
  readonly engine: string | undefined;
  readonly projectId: string | undefined;
  readonly directoryId: string | null;
  readonly icon: string | undefined;
  readonly labels: readonly string[];
}

function contentOf(ctx: Context, card: Card): readonly unknown[] {
  return [
    ctx.runTask,
    card.parentId ?? null,
    card.title,
    card.prompt,
    card.waitsFor.length === 0 ? null : card.waitsFor,
    card.priority ?? null,
    card.lane ?? null,
    card.engine ?? null,
    card.projectId ?? null,
    card.directoryId,
    card.icon ?? null,
    card.labels.length === 0 ? null : card.labels,
  ];
}

async function draftOf(s: Session, id: string, card: Card): Promise<TaskDraft> {
  const { parentId, waitsFor, priority, lane, engine, projectId, directoryId, icon, labels } = card;
  return {
    id,
    title: await seal(s.keys, bindings.title({ task: id }), card.title),
    input: await seal(
      s.keys,
      bindings.input({
        origin: { task: id },
        creator: 'agent',
        forkOf: null,
        agent: null,
        directoryId,
      }),
      card.prompt,
    ),
    createdBy: 'agent',
    machine: s.machine,
    ...(parentId === undefined ? {} : { parentId }),
    ...(waitsFor.length === 0 ? {} : { waitsFor: [...waitsFor] }),
    ...(priority === undefined ? {} : { priority }),
    ...(lane === undefined ? {} : { lane }),
    ...(engine === undefined ? {} : { engine }),
    ...(projectId === undefined ? {} : { projectId }),
    ...(directoryId === null ? {} : { directoryId }),
    ...(icon === undefined ? {} : { icon: await seal(s.keys, bindings.icon({ task: id }), icon) }),
    ...(labels.length === 0
      ? {}
      : { labels: await seal(s.keys, bindings.labels({ task: id }), JSON.stringify(labels)) }),
  };
}

interface Added {
  readonly id: string;
  readonly status: WireTask['status'] | undefined;
  readonly created: boolean | undefined;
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
  if (added.created === false && status !== 'todo') {
    confirm(ctx, `added ${id} ${url}`);
    confirm(ctx, `It was added by an earlier try and its status is now ${status}.`);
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
  const engine = options.engine === undefined ? undefined : checkedEngine(options.engine);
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
  if (engine !== undefined) {
    s.require('engines');
    noteMissingEngine(ctx, engine, ctx.err);
  }
  const parent =
    options.parent === undefined ? undefined : await fetchParent(ctx, s, options.parent);
  const runEngine = engine === undefined ? inheritedEngine(ctx, s, parent) : undefined;
  const waitsFor: string[] = [];
  for (const input of waitsForInputs) {
    const id = await resolveTask(ctx, s, input);
    await fetchTask(s, id);
    waitsFor.push(id);
  }
  const { directoryId, projectId: project } = await place(ctx, s, {
    here: options.here === true,
    explicitProject: requestedProject,
    parent: parent?.wire,
    defaultProject: readLocalDirectories(ctx.dirs.config).defaultProject,
  });

  const card: Card = {
    title,
    prompt,
    parentId: parent?.id,
    waitsFor,
    priority,
    lane,
    engine: engine ?? runEngine,
    projectId: project,
    directoryId,
    icon,
    labels: labels ?? [],
  };
  const proof =
    parent !== undefined && s.supports('follow-up-start') ? fenceOf(ctx, parent.id) : {};
  const send = async (id: string) => ({
    id,
    answer: await s.command(addTaskRoute, { ...(await draftOf(s, id, card)), ...proof }),
  });
  const { id, answer } = await (
    ctx.dryRun ? send(drawTaskId()) : attemptOnce(ctx, ADD_ATTEMPTS, contentOf(ctx, card), send)
  ).catch((error: unknown) => {
    if (!isUnanswered(error)) throw error;
    throw new CliError(
      `${error.message}. The task may have been added. Run the same command again within 10 minutes: it is added once.`,
      error.exitCode,
    );
  });
  announce(
    ctx,
    s,
    { id, status: answer?.task.status, created: answer?.created, waits: waitsFor.length > 0 },
    options.json === true,
  );
}

async function fetchParent(ctx: Context, s: Session, input: string): Promise<OpenTask> {
  return fetchTask(s, await resolveTask(ctx, s, input));
}

function inheritedEngine(
  ctx: Context,
  s: Session,
  parent: OpenTask | undefined,
): string | undefined {
  if (ctx.runTask === null || parent === undefined || !s.supports('engines')) return undefined;
  if ((parent.wire.engine ?? null) !== null) return undefined;
  const chosen = runEngineValue(parent.wire, parent.agent, localAgents(ctx.dirs.config));
  return chosen === null || sameEngine(chosen, null) ? undefined : chosen;
}
