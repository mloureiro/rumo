import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import {
  ackMessagesRoute,
  getTaskRoute,
  heartbeatRoute,
  MAX_ACK_MESSAGES,
  readNotesRoute,
  runInboxRoute,
  updateTaskRoute,
} from '@rumo/contract';

import { localAgents } from '../agents/shared.js';
import type { Context } from '../commands/context.js';
import { stamp } from '../commands/stamped.js';
import { openNote, openTask, type OpenTask } from '../commands/tasks/open.js';
import { sealedNote, sealedSuggestion } from '../commands/tasks/notes.js';
import { loadDispatchConfig, defaultLane } from '../dispatch/config.js';
import { requireWorkerPlatform } from '../dispatch/run.js';
import { createRunRecords } from '../dispatch/run-record.js';
import { selfCommand, workerLogFile } from '../dispatch/spawn.js';
import { readLocalDirectories } from '../directories/local.js';
import { plain } from '../domain/rules.js';
import { CliError, UsageError } from '../errors.js';
import { createRunFiles, PAUSE_SIGNAL } from '../shutdown/index.js';
import { now as clockNow } from '../transport/clock.js';
import { ApiError } from '../transport/errors.js';
import { openSession, type Session } from '../transport/session.js';
import { WatchStore } from '../watch/store.js';
import { eventText } from '../watch/wake.js';
import { keepAwake } from './awake.js';
import { autoTitle, type TitleWriter } from './auto-title.js';
import { failureNote } from './failure-note.js';
import { createLastStartStore } from './last-start.js';
import { knownContextWindow, recordContextWindows } from './context-window.js';
import { deliverKept, type DeliverDeps, type Delivery } from './deliver.js';
import type { Engine, EngineEvent, PreparedRun, ProcessStarter } from './engines/engine.js';
import { ProgramMissingError } from './engines/errors.js';
import {
  engineHost,
  localEngines,
  missingEngine,
  parseEngineValue,
  runEngineValue,
  selectEngine,
  titleWriterFor,
} from './engines/registry.js';
import {
  LANE_PAUSE_NOTICE,
  NOT_MARKED_DONE,
  SHUTDOWN_NOTICE,
  SHUTDOWN_PAUSE_REPORT,
  inboxMessageText,
  lanePauseReport,
} from './messages.js';
import { createOutbox, createRunOutbox, type KeptEnd } from './outbox.js';
import { planRun, type ForkParent, type RunPlan } from './plan.js';
import { boardRules } from './rules.js';
import { shellQuote } from './shell-quote.js';
import { alreadySaid, clearSaid, readSaid, replyText, splitSuggestion } from './said.js';
import { sameReading, type RateLimitReading } from './rate-limit.js';
import { createEndedInStore, listedCover, realPathOrNull } from './ended-in.js';
import { createSessionStore } from './sessions.js';
import { TRANSCRIPT_UPLOAD_MS, createTranscript, transcriptPoster } from './transcript.js';
import { createWorktreeLocks } from './worktree-locks.js';

export const HEARTBEAT_MS = 15_000;
export const WORKER_TICK_MS = 3_000;
export const LOG_LINE_CHARS = 4_000;
export const PAUSE_REAP_MS = 1_000;
export const OUTPUT_DRAIN_MS = 3_000;
export const LEFT_RUNNING_GRACE_MS = 30_000;
export const LANE_PAUSE_GRACE_MS = 2 * 60_000;
export const CLOCK_JUMP_MS = 60_000;
export const END_RETRY_MS = 5_000;
export const CONTEXT_FEATURE = 'context-usage';

export type ClaudeStarter = ProcessStarter;

export interface WorkerDeps {
  readonly session?: Session;
  readonly engine?: Engine;
  readonly startClaude?: ProcessStarter;
  readonly keepAwake?: () => () => void;
  readonly heartbeatMs?: number;
  readonly tickMs?: number;
  readonly uploadMs?: number;
  readonly endRetryMs?: number;
  readonly lanePauseGraceMs?: number;
  readonly stopKillMs?: number;
  readonly leftRunningGraceMs?: number;
  readonly now?: () => number;
  readonly signals?: NodeJS.Process;
  readonly titleWriter?: TitleWriter;
  readonly newSessionId?: () => string;
}

export function boardFirst(self: readonly string[], current: string | undefined): string {
  const program = self.at(-1);
  if (program === undefined || path.basename(program) !== 'rumo' || !path.isAbsolute(program)) {
    return current ?? '';
  }
  return [path.dirname(program), current]
    .filter((part) => part !== undefined && part !== '')
    .join(path.delimiter);
}

export function workingDirectory(ctx: Context, task: OpenTask): string {
  const chosen = readLocalDirectories(ctx.dirs.config).entries.find(
    (entry) => entry.id === task.wire.directoryId,
  )?.path;
  if (chosen === undefined) {
    throw new CliError("no directory to run in: the task's directory is not on this machine");
  }
  return chosen;
}

type Ending =
  | { readonly kind: 'shutdown' }
  | { readonly kind: 'lane-pause' }
  | { readonly kind: 'stop' }
  | { readonly kind: 'limit'; readonly message: string };

export interface RunLimitsInput {
  readonly now: number;
  readonly startedAt: number;
  readonly lastActive: number | null;
  readonly inactivityMinutes: number;
  readonly maxRunHours: number;
}

export function limitReached(input: RunLimitsInput): string | null {
  if (input.now - input.startedAt > input.maxRunHours * 3_600_000) {
    return `Stopped after ${input.maxRunHours} hours, the longest a run may take.`;
  }
  if (input.now - (input.lastActive ?? input.startedAt) > input.inactivityMinutes * 60_000) {
    return `Stopped: the agent made no tool call for ${input.inactivityMinutes} minutes.`;
  }
  return null;
}

async function forkParentOf(s: Session, id: string): Promise<ForkParent | undefined> {
  try {
    const parent = await s.query(getTaskRoute, {
      id,
      ...(s.supports('engines') ? { withEngine: true as const } : {}),
    });
    return { id: parent.id, sessionId: parent.sessionId, engine: parent.engine };
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return undefined;
    throw error;
  }
}

export async function runWorker(
  ctx: Context,
  task: string,
  deps: WorkerDeps = {},
): Promise<number> {
  requireWorkerPlatform(ctx, 'worker');
  const s = deps.session ?? (await openSession({ rt: ctx.rt, dirs: ctx.dirs, dryRun: false }));
  const files = createRunFiles(ctx.dirs.run);
  const records = createRunRecords(ctx.dirs.run);
  const sessions = createSessionStore(ctx.dirs.state);
  const lastStarts = createLastStartStore(ctx.dirs.state);
  const endedIn = createEndedInStore(ctx.dirs.state);
  const locks = createWorktreeLocks(ctx.dirs.state, ctx.rt.exec);
  const watches = new WatchStore(ctx.dirs.state);
  const config = loadDispatchConfig(ctx.dirs.config);
  const host = engineHost(ctx, deps.startClaude);
  const clock = deps.now ?? ((): number => clockNow(ctx.rt.env));
  const logFile = workerLogFile(ctx, task);
  mkdirSync(path.dirname(logFile), { recursive: true, mode: 0o700 });
  const log = (line: string): void => {
    appendFileSync(logFile, `${stamp(ctx.rt.env, line).slice(0, LOG_LINE_CHARS)}\n`, {
      mode: 0o600,
    });
  };
  const describe = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);

  const wire = await s.query(getTaskRoute, {
    id: task,
    ...(s.supports('follow-up-start') ? { withFollowUpStart: true as const } : {}),
    ...(s.supports('engines') ? { withEngine: true as const } : {}),
  });
  const opened = await openTask(s.keys, wire);
  if (wire.status !== 'running' || wire.machine !== s.machine) {
    throw new CliError(
      `${task} is ${wire.status} on ${wire.machine ?? 'no machine'}, not running here`,
    );
  }
  const fence = wire.run === undefined ? {} : { run: wire.run };
  const record = records.read(task);
  const lane = record?.lane ?? defaultLane(config.lanes).name;

  const outbox = createRunOutbox(createOutbox(ctx.dirs.state), log);
  const delivery: DeliverDeps = { session: s, outbox, watches, now: clock, log };
  const stamped = (): { at: string; run?: string } => ({
    at: new Date(clock()).toISOString(),
    ...fence,
  });
  const keepReport = async (how: 'fail' | 'pause' | 'stopped', text: string): Promise<void> => {
    const report = await sealedNote(s.keys, task, 'system', 'event', text);
    outbox.add(task, { kind: 'end', ...stamped(), how, report });
  };
  const keepFinish = async (): Promise<void> => {
    const notDone = wire.autoDone
      ? {
          ...(await sealedNote(s.keys, task, 'system', 'comment', NOT_MARKED_DONE)),
          noteId: randomUUID(),
        }
      : undefined;
    const end: KeptEnd = {
      kind: 'end',
      ...stamped(),
      how: 'finish',
      ...(notDone === undefined ? {} : { notDone }),
    };
    outbox.add(task, end);
  };
  const deliverEnd = async (hurry?: AbortSignal): Promise<Delivery> => {
    let delivered = await deliverKept(delivery, task);
    if (delivered.left > 0) {
      await delay(deps.endRetryMs ?? END_RETRY_MS, undefined, {
        ...(hurry === undefined ? {} : { signal: hurry }),
      }).catch(() => undefined);
      const again = await deliverKept(delivery, task);
      delivered = {
        ...again,
        task: again.task ?? delivered.task,
        end: again.end ?? delivered.end,
      };
    }
    if (delivered.left > 0) {
      const lost = outbox.list(task).filter((entry) => entry.file === null).length;
      const kept = delivered.left - lost;
      if (kept > 0) log(`KEPT ${kept} message(s) for ${task}: sent when the server answers`);
      if (lost > 0) {
        log(`WARN ${lost} message(s) for ${task} lost: they could not be kept on disk`);
      }
    }
    return delivered;
  };
  const startFailure = async (reason: string): Promise<number> => {
    log(`FAILED ${reason}`);
    await keepReport('fail', `The worker could not start: ${reason}`);
    await deliverEnd();
    records.clear(task);
    files.clear(task);
    return 1;
  };

  const prompt = opened.input;
  let engine: Engine;
  let cwd: string;
  let plan: RunPlan;
  let agent: { name: string; definition: ReturnType<typeof localAgents>[string] } | undefined;
  try {
    const agents = localAgents(ctx.dirs.config);
    if (prompt === null) throw new CliError('the prompt cannot be decrypted with this data key');
    cwd = workingDirectory(ctx, opened);
    if (opened.agent !== null) {
      const definition = agents[opened.agent];
      if (definition === undefined) {
        throw new CliError(
          `the task runs as agent ${opened.agent}, which is not defined on this machine`,
        );
      }
      agent = { name: opened.agent, definition };
    }
    const chosen = runEngineValue(wire, opened.agent, agents);
    const missing = missingEngine(chosen);
    if (missing !== null) throw new CliError(`${missing} is not installed on ${s.machine}.`);
    engine = deps.engine ?? selectEngine(chosen, host);
    const { family } = parseEngineValue(chosen);
    const probed = localEngines(host).find((entry) => entry.id === family);
    if (probed?.supported === false && probed.version !== null && probed.problem !== undefined) {
      throw new CliError(
        `${engine.labels.name} on ${s.machine}: ${probed.problem}. Run \`${engine.labels.program} update\` and restart the worker, then Retry.`,
      );
    }
    const notes =
      (wire.next === 'resume' && wire.sessionId !== null) || wire.forkOf === undefined
        ? await Promise.all(
            (await s.query(readNotesRoute, { id: task })).notes.map((note) =>
              openNote(s.keys, task, note),
            ),
          )
        : [];
    const parent =
      wire.forkOf !== undefined && !(wire.next === 'resume' && wire.sessionId !== null)
        ? await forkParentOf(s, wire.forkOf)
        : undefined;
    plan = planRun({
      task: opened,
      input: prompt,
      notes,
      sessions,
      lastStart: lastStarts.read(task),
      parent,
      newSessionId: deps.newSessionId ?? (() => engine.newSessionId()),
      session: engine.labels.session,
    });
    if (plan.kind === 'blocked') throw new CliError(plan.reason);
  } catch (error) {
    return startFailure(describe(error));
  }

  const listedDir = cwd;
  const listedPaths = (): string[] =>
    readLocalDirectories(ctx.dirs.config).entries.map((entry) => entry.path);
  if (plan.kind === 'resume') {
    const ended = endedIn.read(task, plan.sessionId);
    if (ended !== null && ended !== listedDir) {
      if (listedCover(ended, listedPaths(), realPathOrNull)) cwd = ended;
      else
        log(
          `the session ended in ${plain(ended)}, which is gone or not listed; the resume starts in ${plain(listedDir)}`,
        );
    }
  }

  const hookCommand = [...selfCommand(ctx, 'internal', 'hook'), ctx.dirs.run, task]
    .map(shellQuote)
    .join(' ');
  const env: Record<string, string | undefined> = {
    ...ctx.rt.env,
    PATH: boardFirst(ctx.rt.self, ctx.rt.env.PATH),
    RUMO_TASK: task,
    RUMO_PROFILE: ctx.dirs.profile,
    RUMO_START_DIR: listedDir,
    ...(wire.run === undefined ? {} : { RUMO_RUN: wire.run }),
    ...(agent === undefined ? {} : { RUMO_RESTRICTED: '1' }),
  };
  let prepared: PreparedRun;
  try {
    prepared = engine.prepare({
      plan,
      task,
      runDir: ctx.dirs.run,
      cwd,
      env,
      model: wire.model,
      effort: wire.effort,
      rules: boardRules({
        id: task,
        autoDone: wire.autoDone,
        restricted: agent !== undefined,
        startsFollowUps: wire.startsFollowUps === true,
      }),
      hookCommand,
      home: ctx.rt.homedir,
      agent,
    });
  } catch (error) {
    return startFailure(
      error instanceof ProgramMissingError ? error.note(s.machine) : describe(error),
    );
  }

  const startedAt = clock();
  try {
    if (plan.kind !== 'resume' && plan.sessionId !== null) sessions.record(task, plan.sessionId);
    await s.command(updateTaskRoute, {
      id: task,
      ...fence,
      next: 'fresh',
      ...(plan.kind === 'resume' || plan.sessionId === null ? {} : { sessionId: plan.sessionId }),
    });
  } catch (error) {
    log(`WARN session not recorded: ${describe(error)}`);
  }

  const stopAwake = (
    deps.keepAwake ??
    (() =>
      keepAwake(ctx.rt.platform, process.pid, spawn, (message) =>
        log(`WARN caffeinate did not start: ${message}`),
      ))
  )();

  let lastTurn: { text: string; isError: boolean } | null = null;
  let written: Promise<void> = Promise.resolve();
  let replies: Promise<void> = Promise.resolve();
  let delivering = 0;
  let ending: Ending | null = null;
  let lanePauseTold = false;
  let leftRunning = false;
  let lastUsage: RateLimitReading | undefined;
  let recordedSession: string | null = plan.sessionId;
  const handed = new Set<string>();
  const awaiting = new Map<string, readonly string[]>();
  const takenIn = new Set<string>();
  let acks: Promise<void> = Promise.resolve();

  const acknowledge = async (ids: readonly string[]): Promise<void> => {
    for (let start = 0; start < ids.length; start += MAX_ACK_MESSAGES) {
      const batch = ids.slice(start, start + MAX_ACK_MESSAGES);
      await s
        .command(ackMessagesRoute, { id: task, ...fence, ids: batch })
        .catch((error: unknown) => {
          log(`WARN acknowledging messages failed: ${describe(error)}`);
        });
    }
  };

  const dropHandedEvents = (noteIds: readonly string[]): void => {
    const carried = watches.events(task).filter((event) => noteIds.includes(event.id));
    if (carried.length === 0) return;
    watches.removeEvents(
      task,
      carried.map((event) => event.id),
    );
    log(`the prompt already has the watch events ${carried.map((event) => event.name).join(', ')}`);
  };

  const transcript = createTranscript({
    keys: s.keys,
    taskId: task,
    runId: randomUUID(),
    startedAt: new Date(startedAt).toISOString(),
    sessionId: plan.sessionId,
    resumed: plan.kind === 'resume',
    post: transcriptPoster(s),
    log,
    now: () => new Date(clock()),
    reportContext: s.supports(CONTEXT_FEATURE),
    windowOf: (name) => knownContextWindow(ctx.dirs.state, name),
  });
  const transcribe = s.supports('transcripts');

  const deliverWatchEvents = (): number => {
    if (ending !== null || records.pauseRequestedAt(task) !== null) return 0;
    let sent = 0;
    for (const event of watches.events(task)) {
      if (!channel.send(eventText(event))) break;
      watches.deleteEvent(event);
      sent += 1;
      log(`handed the agent the watch event ${event.name}`);
    }
    return sent;
  };

  const lookAtInbox = async (): Promise<number> => {
    if (!s.supports('run-inbox') || leftRunning || ending !== null) return 0;
    let inbox;
    try {
      inbox = await s.query(runInboxRoute, { id: task, ...fence });
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        leftRunning = true;
        log('the task is no longer running: the agent may end its turn, then it is stopped');
        channel.closeInput();
        setTimeout(() => {
          channel.stop(deps.stopKillMs);
        }, deps.leftRunningGraceMs ?? LEFT_RUNNING_GRACE_MS).unref();
      } else log(`WARN run inbox failed: ${describe(error)}`);
      return 0;
    }
    if (inbox.stop) {
      ending = { kind: 'stop' };
      log('the user asked to stop: interrupted the agent');
      channel.stop(deps.stopKillMs);
      await s
        .command(ackMessagesRoute, { id: task, ...fence, ids: [], stop: true })
        .catch((error: unknown) => {
          log(`WARN acknowledging the stop failed: ${describe(error)}`);
        });
      return 0;
    }
    const acknowledged: string[] = [];
    let sent = 0;
    for (const message of inbox.messages) {
      if (takenIn.has(message.id)) {
        acknowledged.push(message.id);
        continue;
      }
      if (handed.has(message.id)) continue;
      const note = await openNote(s.keys, task, message);
      if (message.author !== 'user' || message.kind !== 'comment' || note.text === null) {
        log(
          `a note in the run inbox is not a readable comment of the user's; acknowledged (${message.id})`,
        );
        acknowledged.push(message.id);
        continue;
      }
      const uuid = randomUUID();
      if (!channel.send(inboxMessageText(note.text), uuid)) break;
      handed.add(message.id);
      awaiting.set(uuid, [message.id]);
      sent += 1;
      log(`handed the agent a message of the user's (${message.id})`);
    }
    await acknowledge(acknowledged);
    return sent;
  };

  const endTurn = async (): Promise<void> => {
    const sent = (await lookAtInbox()) + deliverWatchEvents();
    if (sent === 0) channel.closeInput();
  };

  const promptUuid = randomUUID();
  const rememberStart = (): void => {
    if (wire.runStartedAt === null) return;
    try {
      lastStarts.record(task, wire.runStartedAt);
    } catch (error) {
      log(`WARN the start of the run was not recorded: ${describe(error)}`);
    }
  };

  const queueDelivery = (): void => {
    delivering += 1;
    replies = Promise.all([replies, written])
      .then(async () => {
        await deliverKept(delivery, task, { unfinishedRun: { run: wire.run } });
      })
      .catch((error: unknown) => {
        log(`WARN the kept messages were not sent: ${describe(error)}`);
      })
      .finally(() => {
        delivering -= 1;
      });
  };

  const onEvent = (event: EngineEvent): void => {
    switch (event.kind) {
      case 'output':
        log(event.line);
        records.touchActive(task, new Date(clock()));
        return;
      case 'diagnostic':
        log(event.line.trimEnd());
        return;
      case 'windows':
        try {
          recordContextWindows(ctx.dirs.state, event.windows, event.model, new Date(clock()));
        } catch (error) {
          log(`WARN the model's context window was not recorded: ${describe(error)}`);
        }
        return;
      case 'taken': {
        if (event.id === promptUuid) rememberStart();
        const ids = awaiting.get(event.id);
        if (ids !== undefined) {
          awaiting.delete(event.id);
          for (const id of ids) takenIn.add(id);
          acks = acks.then(() => acknowledge(ids));
        }
        return;
      }
      case 'session':
        if (event.id.toLowerCase() !== recordedSession) {
          recordedSession = event.id.toLowerCase();
          try {
            sessions.record(task, recordedSession);
            transcript.setSession(recordedSession);
            void s
              .command(updateTaskRoute, { id: task, ...fence, sessionId: recordedSession })
              .catch((error: unknown) => {
                log(`WARN session not recorded: ${describe(error)}`);
              });
          } catch {
            log(`WARN the agent reported a session id that is not valid: ${event.id.slice(0, 40)}`);
          }
        }
        return;
      case 'usage':
        if (lastUsage === undefined || !sameReading(event.reading, lastUsage)) {
          lastUsage = event.reading;
          try {
            engine.usage?.record(event.reading, new Date(clock()));
          } catch (error) {
            log(`WARN the run's usage was not recorded: ${describe(error)}`);
          }
        }
        return;
      case 'context':
        if (transcribe) transcript.setContext(event.reading);
        return;
      case 'drafts':
        if (transcribe) transcript.add(event.drafts);
        return;
      case 'turn-ended': {
        lastTurn = { text: event.text, isError: event.isError };
        const reply = event.text;
        if (!event.isError && reply.trim() !== '') {
          const said = readSaid(ctx.dirs.run, task);
          clearSaid(ctx.dirs.run, task);
          const { body, suggestion } = splitSuggestion(reply);
          if (!alreadySaid(said, body)) {
            written = written.then(async () => {
              try {
                const note = await sealedNote(s.keys, task, 'agent', 'comment', replyText(body));
                let sealedReply: string | undefined;
                if (suggestion !== null) {
                  try {
                    sealedReply = await sealedSuggestion(s.keys, task, suggestion);
                  } catch (error) {
                    if (!(error instanceof UsageError)) throw error;
                    log('WARN the suggested reply was too long and was left out');
                  }
                }
                outbox.add(task, {
                  kind: 'note',
                  at: new Date(clock()).toISOString(),
                  noteId: randomUUID(),
                  author: 'agent',
                  ...note,
                  ...(sealedReply === undefined ? {} : { suggestion: sealedReply }),
                });
              } catch (error) {
                log(`WARN the reply was not posted: ${describe(error)}`);
              }
            });
            queueDelivery();
          }
        }
        void replies.then(endTurn).catch(() => channel.closeInput());
      }
    }
  };

  const agentRun = prepared.start(onEvent);
  const { channel } = agentRun;
  files.writeId(task, 'pid', process.pid);
  if (agentRun.processGroup !== undefined) files.writeId(task, 'pgid', agentRun.processGroup);
  records.touchActive(task, new Date(clock()));
  log(
    `STARTED ${task} in ${cwd} (${plan.kind}${plan.kind === 'fork' ? ` of ${plan.parent}` : ''}, session ${recordedSession ?? 'to be reported'})`,
  );
  const lockLine = await locks.hold(task, cwd).catch(() => undefined);
  if (lockLine !== undefined) log(lockLine);

  if (plan.kind === 'fork') channel.send(prompt as string, promptUuid);
  else {
    if (channel.send(plan.prompt.text, promptUuid)) {
      dropHandedEvents(plan.prompt.boardNoteIds);
      if (plan.prompt.noteIds.length > 0 && s.supports('run-inbox')) {
        for (const id of plan.prompt.noteIds) handed.add(id);
        awaiting.set(promptUuid, plan.prompt.noteIds);
      }
    }
  }

  let lastSeen: number | null | undefined;
  const heartbeat = (): void => {
    const seen = records.lastActive(task)?.getTime() ?? null;
    if (seen === lastSeen) return;
    lastSeen = seen;
    void s
      .command(heartbeatRoute, { id: task, ...fence, lane, borrowed: record?.borrowed ?? false })
      .catch(() => undefined);
  };
  heartbeat();
  const beat = setInterval(heartbeat, deps.heartbeatMs ?? HEARTBEAT_MS);
  beat.unref();

  let lastUpload = Date.now();
  let lastTick = clock();
  let idleFrom = 0;
  let ticking = false;
  const tick = async (): Promise<void> => {
    if (ticking) return;
    ticking = true;
    try {
      const at = clock();
      if (at - lastTick > CLOCK_JUMP_MS) {
        idleFrom = at;
        log(`the clock jumped ${Math.round((at - lastTick) / 1000)} s: the idle time starts over`);
      }
      lastTick = at;
      if (Date.now() - lastUpload >= (deps.uploadMs ?? TRANSCRIPT_UPLOAD_MS)) {
        lastUpload = Date.now();
        if (transcribe) void transcript.flush();
        if (delivering === 0 && outbox.list(task).length > 0) queueDelivery();
      }
      const requestedAt = records.pauseRequestedAt(task);
      if (requestedAt !== null && ending === null) {
        if (!lanePauseTold && channel.send(LANE_PAUSE_NOTICE)) {
          lanePauseTold = true;
          log('the lane needs the slot: asked the agent to post a status and end its turn');
        }
        if (at - requestedAt.getTime() > (deps.lanePauseGraceMs ?? LANE_PAUSE_GRACE_MS)) {
          ending = { kind: 'lane-pause' };
          log('the agent did not end its turn after the pause request: interrupted');
          channel.stop(PAUSE_REAP_MS);
        }
      }
      if (ending === null) {
        const limit = limitReached({
          now: at,
          startedAt,
          lastActive: Math.max(records.lastActive(task)?.getTime() ?? startedAt, idleFrom),
          inactivityMinutes: config.inactivityMinutes,
          maxRunHours: config.maxRunHours,
        });
        if (limit !== null) {
          ending = { kind: 'limit', message: limit };
          log(limit);
          channel.stop(deps.stopKillMs);
        }
      }
      if (channel.open) {
        await lookAtInbox();
        deliverWatchEvents();
      }
    } catch (error) {
      log(`WARN worker tick failed: ${describe(error)}`);
    } finally {
      ticking = false;
    }
  };
  const ticker = setInterval(() => {
    void tick();
  }, deps.tickMs ?? WORKER_TICK_MS);
  ticker.unref();

  let agentExited = false;
  const pauseSignalled = new AbortController();
  const processRef = deps.signals ?? process;
  const onPause = (): void => {
    pauseSignalled.abort();
    if (agentExited || ending !== null) return;
    ending = { kind: 'shutdown' };
    const deadline = files.shutdownDeadline(task)?.getTime() ?? clock() + 5_000;
    log('PAUSING the machine is shutting down');
    channel.send(SHUTDOWN_NOTICE);
    setTimeout(
      () => {
        channel.stop(PAUSE_REAP_MS);
      },
      Math.max(0, deadline - clock()),
    ).unref();
  };
  processRef.on(PAUSE_SIGNAL, onPause);

  const autoTitled = autoTitle({
    s,
    task: opened,
    cwd,
    write: deps.titleWriter ?? titleWriterFor(host),
    signal: pauseSignalled.signal,
    log,
  });

  const { code, spawnError } = await agentRun.exited;
  agentExited = true;
  channel.killGroup();
  await Promise.race([
    agentRun.drained,
    new Promise<void>((resolve) => {
      setTimeout(resolve, OUTPUT_DRAIN_MS).unref();
    }),
  ]);
  clearInterval(beat);
  clearInterval(ticker);
  await written;

  const settleEndedIn = async (): Promise<string> => {
    const last = records.lastCwd(task);
    if (last === null) return cwd;
    if (listedCover(last, listedPaths(), realPathOrNull)) {
      if (recordedSession !== null) endedIn.record(task, recordedSession, last);
      if (last !== listedDir) log(`the session ended in ${plain(last)}`);
      return last;
    }
    if (recordedSession !== null) endedIn.record(task, recordedSession, listedDir);
    log(
      `the session ended in ${plain(last)}, not a listed directory; the next resume starts in ${plain(listedDir)}`,
    );
    try {
      const note = await sealedNote(
        s.keys,
        task,
        'system',
        'comment',
        `The agent ended in ${plain(last)}, which is not a listed directory on ${s.machine}. The next resume starts in ${plain(listedDir)}.`,
      );
      outbox.add(task, {
        kind: 'note',
        at: new Date(clock()).toISOString(),
        noteId: randomUUID(),
        author: 'system',
        ...note,
      });
    } catch (error) {
      log(`WARN could not add the note: ${describe(error)}`);
    }
    return listedDir;
  };
  let keep = cwd;
  try {
    keep = await settleEndedIn();
  } catch (error) {
    log(`WARN could not record where the session ended: ${describe(error)}`);
  }

  let outcome = 0;
  let finished = false;
  let paused = false;
  try {
    const pauseRequested = records.pauseRequestedAt(task) !== null;
    const why = ending as Ending | null;
    const turn = lastTurn as { text: string; isError: boolean } | null;
    if (why?.kind === 'shutdown') {
      paused = true;
      await keepReport('pause', SHUTDOWN_PAUSE_REPORT);
    } else if (why?.kind === 'stop') {
      await keepReport('stopped', 'Stopped by you.');
    } else if (
      why?.kind === 'lane-pause' ||
      (why === null && pauseRequested && spawnError === null)
    ) {
      paused = true;
      await keepReport('pause', lanePauseReport(s.machine, lane));
    } else if (why?.kind === 'limit') {
      outcome = 1;
      await keepReport('fail', why.message);
    } else if (spawnError !== null) {
      outcome = 1;
      await keepReport('fail', `The agent could not be started: ${spawnError.message}`);
    } else if (turn === null || turn.isError) {
      outcome = 1;
      await keepReport(
        'fail',
        failureNote({
          machine: s.machine,
          logPath: logFile,
          homedir: ctx.rt.homedir,
          result: turn === null ? null : { text: turn.text },
          exitCode: code,
          reason: (input) => engine.failureReason(input),
        }),
      );
    } else {
      await keepFinish();
    }
    if (transcribe) await transcript.flush();
    await replies;
    await acks;
    const delivered = await deliverEnd(pauseSignalled.signal);
    if (delivered.left === 0 && delivered.end === 'superseded') {
      outcome = 0;
      paused = false;
    } else if (delivered.left === 0 && delivered.end === 'refused') outcome = 1;
    finished =
      delivered.left === 0 &&
      (delivered.task?.status === 'done' || delivered.task?.closed === true);
  } catch (error) {
    log(`WARN reporting the end failed: ${describe(error)}`);
    outcome = 1;
  } finally {
    if (paused) pauseSignalled.abort();
    await autoTitled;
    processRef.off(PAUSE_SIGNAL, onPause);
    stopAwake();
    if (finished) {
      for (const line of await locks.release(task).catch(() => [])) log(line);
    } else {
      for (const line of await locks.release(task, keep).catch(() => [])) log(line);
    }
    prepared.cleanup();
    files.clear(task);
    records.clear(task);
  }
  log(`ENDED ${task} ${outcome === 0 ? 'ok' : 'failed'}`);
  return outcome;
}
