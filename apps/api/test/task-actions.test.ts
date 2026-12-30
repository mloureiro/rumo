import { randomUUID } from 'node:crypto';

import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { directory, machine, note, project, task } from '../src/db/schema/index.js';
import type { ScopedDatabase } from '../src/modules/database/index.js';
import {
  ackRunMessages,
  ackWatchStops,
  addMachineNote,
  addTaskPr,
  answerQuestion,
  applyPolish,
  askTask,
  configureTask,
  createTask,
  dismissQuestion,
  editPrompt,
  failTask,
  forkTask,
  getTask,
  heartbeatTask,
  listTasks,
  markTaskDone,
  pauseTask,
  readNotes,
  readRunInbox,
  removeTaskPr,
  replyToTask,
  sendToTask,
  setTaskClosed,
  setTaskPrStates,
  setTaskPriority,
  setTaskProject,
  setTaskWatches,
  stopTask,
  stopTaskWatch,
  stoppedTask,
  takeBackTask,
  taskDetail,
  toThreadNote,
  updateTask,
  waitTask,
  wakeTask,
  type NewTask,
} from '../src/modules/tasks/index.js';
import { addNote } from '../src/modules/tasks/notes.js';
import { presentListItems } from '../src/modules/tasks/present.js';
import { recordServerEvent } from '../src/modules/tasks/server-events.js';
import { claimTask } from './fixtures/runnable.js';
import { TARGETS, type OpenedTarget } from './integration/targets.js';
import { envelope, rowsOf, seedUser } from './integration/support.js';

const refusal = async (work: Promise<unknown>): Promise<string> => {
  try {
    await work;
  } catch (error) {
    const { code } = error as { code?: string };
    if (typeof code === 'string') return code;
    throw error;
  }
  throw new Error('the call was accepted');
};

const message = (text = 'a') => ({ body: envelope(40 + text.length) });
const user = { by: 'owner' };
const MINUTE = 60_000;

describe.each(TARGETS)('task actions on $name', (target) => {
  describe.skipIf(!target.enabled)('', () => {
    let opened: OpenedTarget;
    let counter = 0;

    beforeAll(async () => {
      opened = await target.open();
    });

    afterAll(async () => {
      await opened.cleanup();
    });

    const newBoard = async () => {
      counter += 1;
      const owner = `owner${counter}`;
      const { projectId } = await seedUser(opened.database, owner);
      const use = <T>(work: (tx: ScopedDatabase) => Promise<T>) =>
        opened.database.withOwner(owner, work);
      let ids = 0;
      const add = async (extra: Partial<NewTask> = {}) => {
        ids += 1;
        const { task: created } = await use((tx) =>
          createTask(tx, { id: `t${ids}`, title: envelope(), input: envelope(), ...extra }),
        );
        return created;
      };
      const running = async (machineName = 'm1', extra: Partial<NewTask> = {}) => {
        const created = await add(extra);
        return use((tx) => claimTask(tx, created.id, machineName));
      };
      const notesOf = (id: string) => use((tx) => readNotes(tx, id));
      const seedMachine = (id: string) =>
        use((tx) =>
          tx.insert(machine).values({ id, tokenHash: randomUUID().replaceAll('-', '').repeat(2) }),
        );
      const seedDirectory = async (machineId: string, inProject = projectId) => {
        const id = randomUUID();
        await use((tx) =>
          tx.insert(directory).values({ id, machineId, projectId: inProject, path: envelope() }),
        );
        return id;
      };
      const quiet = (id: string, at: Date | null) =>
        use((tx) => tx.update(task).set({ lastActiveAt: at }).where(eq(task.id, id)));
      const lastOf = async (id: string) => {
        const [item] = await use(async (tx) =>
          presentListItems(tx, [await getTask(tx, id)], { withServerNote: true }),
        );
        return item!.lastNote;
      };
      return {
        owner,
        projectId,
        use,
        add,
        running,
        notesOf,
        lastOf,
        seedMachine,
        seedDirectory,
        quiet,
      };
    };

    it('[api-064] take-back works only on a running task quiet for 20 minutes and moves it to needs-me', async () => {
      const board = await newBoard();
      const idle = await board.add();
      expect(await refusal(board.use((tx) => takeBackTask(tx, idle.id, user)))).toBe('conflict');
      const running = await board.running();
      expect(await refusal(board.use((tx) => takeBackTask(tx, running.id, user)))).toBe('conflict');
      const soon = new Date(Date.now() + 19 * MINUTE);
      expect(await refusal(board.use((tx) => takeBackTask(tx, running.id, user, soon)))).toBe(
        'conflict',
      );
      const later = new Date(Date.now() + 21 * MINUTE);
      const taken = await board.use((tx) => takeBackTask(tx, running.id, user, later));
      expect(taken).toMatchObject({ status: 'needs-me', runId: null, machine: 'm1' });
      const events = (await board.notesOf(running.id)).filter((entry) => entry.author === 'server');
      expect(events.map((entry) => entry.body)).toEqual([
        'Moved from todo to running.',
        'Taken back from m1: no sign of life for 20 minutes.',
      ]);
    });

    it('[api-160] a move a machine makes leaves an event with the machine, before a failure or a question and after the rest', async () => {
      const board = await newBoard();
      const caller = { machine: 'm1' };
      const wakeAt = new Date(Date.now() + 60 * MINUTE);
      const said = { ...message(), wakeAt, check: false };
      const endings = {
        failed: (id: string) => board.use((tx) => failTask(tx, id, message(), caller)),
        asked: (id: string) =>
          board.use((tx) => askTask(tx, id, { ...message(), questions: envelope() }, caller)),
        paused: (id: string) => board.use((tx) => pauseTask(tx, id, message(), caller)),
        waited: (id: string) => board.use((tx) => waitTask(tx, id, said, caller)),
        ended: (id: string) =>
          board.use((tx) => updateTask(tx, id, { status: 'needs-me' }, caller)),
      };
      const told = async (end: keyof typeof endings) => {
        const { id } = await board.running();
        await endings[end](id);
        return (await board.notesOf(id))
          .slice(1)
          .map((entry) => (entry.author === 'server' ? `${entry.body} ${entry.by}` : entry.kind));
      };
      expect(await told('failed')).toEqual(['Moved from running to needs-me. m1', 'event']);
      expect(await told('asked')).toEqual(['Moved from running to needs-me. m1', 'question']);
      expect(await told('paused')).toEqual(['event', 'Moved from running to todo. m1']);
      expect(await told('waited')).toEqual(['comment', 'Moved from running to waiting. m1']);
      expect(await told('ended')).toEqual(['Moved from running to needs-me. m1']);
    });

    it('[api-161] a list item keeps the message beside a move into or out of a run as its last note', async () => {
      const board = await newBoard();
      const said = { ...message(), author: 'agent', kind: 'comment', by: 'm1' } as const;
      const { id } = await board.running();
      expect(await board.lastOf(id)).toBeNull();
      await board.use((tx) => addNote(tx, id, said));
      await board.use((tx) => updateTask(tx, id, { status: 'needs-me' }, { machine: 'm1' }));
      expect(await board.lastOf(id)).toMatchObject({ author: 'agent', kind: 'comment' });
      await board.use((tx) => setTaskClosed(tx, id, true, user));
      expect(await board.lastOf(id)).toMatchObject({ author: 'server', serverText: 'Closed.' });
    });

    type Board = Awaited<ReturnType<typeof newBoard>>;
    type Step = (board: Board, id: string) => Promise<unknown>;

    const agent = { machine: 'm1' };
    const fail: Step = (board, id) => board.use((tx) => failTask(tx, id, message(), agent));
    const ask: Step = (board, id) =>
      board.use((tx) => askTask(tx, id, { ...message(), questions: envelope() }, agent));
    const dismiss: Step = (board, id) =>
      board.use(async (tx) => {
        const { openQuestionNoteId } = await getTask(tx, id);
        return dismissQuestion(tx, { id, questionNoteId: openQuestionNoteId! });
      });
    const ownerComment: Step = (board, id) =>
      board.use((tx) => replyToTask(tx, { id, message: message(), resume: false }, user));
    const agentComment: Step = (board, id) =>
      board.use((tx) => addMachineNote(tx, id, message(), agent));
    const changePriority: Step = (board, id) =>
      board.use((tx) => setTaskPriority(tx, id, 'high', user));
    const applyPrompt: Step = async (board, id) => {
      const writer = await board.add({ parentId: id });
      const polishId = randomUUID();
      await board.use((tx) =>
        addMachineNote(tx, writer.id, { ...message(), kind: 'polish', noteId: polishId }, agent),
      );
      await board.use((tx) =>
        applyPolish(
          tx,
          { id, polishId, title: envelope(), input: envelope(), previous: message() },
          user,
          new Set(),
        ),
      );
    };
    const startFollowUp: Step = (board, id) =>
      board.use((tx) =>
        recordServerEvent(tx, id, { type: 'follow-up-started', id: 'follow-up' }, null),
      );
    const takeBack: Step = (board, id) =>
      board.use((tx) => takeBackTask(tx, id, user, new Date(Date.now() + 21 * MINUTE)));
    const continueByReply: Step = (board, id) =>
      board.use((tx) => replyToTask(tx, { id, message: message(), resume: true }, user));
    const claim: Step = (board, id) => board.use((tx) => claimTask(tx, id, 'm1'));
    const endSilently: Step = (board, id) =>
      board.use((tx) => updateTask(tx, id, { status: 'needs-me' }, agent));
    const close: Step = (board, id) => board.use((tx) => setTaskClosed(tx, id, true, user));

    const failure = { author: 'system', kind: 'event' };
    const question = { author: 'agent', kind: 'question' };
    const closed = { author: 'server', serverText: 'Closed.' };
    const run = async (board: Board) => (await board.running()).id;
    const neverRun = async (board: Board) => (await board.add({ status: 'needs-me' })).id;

    it.each([
      ['fail, owner comment', run, [fail, ownerComment], failure],
      ['fail, priority change', run, [fail, changePriority], failure],
      ['fail, applied prompt', run, [fail, applyPrompt], failure],
      ['fail, follow-up started', run, [fail, startFollowUp], failure],
      [
        'take-back, owner comment',
        run,
        [takeBack, ownerComment],
        {
          author: 'server',
          serverText: 'Taken back from m1: no sign of life for 20 minutes.',
        },
      ],
      ['question, owner comment', run, [ask, ownerComment], question],
      ['question, agent comment', run, [ask, agentComment], question],
      ['fail, agent comment', run, [fail, agentComment], { author: 'agent', kind: 'comment' }],
      [
        'agent comment, a silent end, owner comment',
        run,
        [agentComment, endSilently, ownerComment],
        { author: 'agent', kind: 'comment' },
      ],
      [
        'question, dismissed, owner comment',
        run,
        [ask, dismiss, ownerComment],
        { author: 'user', kind: 'comment' },
      ],
      [
        'fail, then a later run that ends without a word',
        run,
        [fail, continueByReply, claim, endSilently],
        { author: 'user', kind: 'comment' },
      ],
      ['no run, owner comment', neverRun, [ownerComment], { author: 'user', kind: 'comment' }],
      ['question, owner comment, closed', run, [ask, ownerComment, close], closed],
    ])(
      '[api-185] the last note of a task in needs-me after %s',
      async (_, start, steps, expected) => {
        const board = await newBoard();
        const id = await start(board);
        for (const step of steps) await step(board, id);
        expect(await board.lastOf(id)).toMatchObject(expected);
      },
    );

    it('[api-064] a running task that never reported activity can be taken back', async () => {
      const board = await newBoard();
      const running = await board.running();
      await board.quiet(running.id, null);
      expect((await board.use((tx) => takeBackTask(tx, running.id, user))).status).toBe('needs-me');
    });

    it('[api-065] stop sets a stop request and the run inbox delivers pending messages to that run only', async () => {
      const board = await newBoard();
      const running = await board.running();
      const run = running.runId!;
      await board.use((tx) => sendToTask(tx, { id: running.id, message: message('x') }, user));
      const stopped = await board.use((tx) =>
        stopTask(tx, { id: running.id, message: message('y') }, user),
      );
      expect(stopped.stopRequestedAt).not.toBeNull();
      expect(stopped.stopMessageId).not.toBeNull();

      expect(
        await refusal(board.use((tx) => readRunInbox(tx, running.id, { machine: 'm2', run }))),
      ).toBe('forbidden');
      expect(
        await refusal(
          board.use((tx) =>
            readRunInbox(tx, running.id, { machine: 'm1', run: 'a-later-run-id-0001' }),
          ),
        ),
      ).toBe('conflict');
      const inbox = await board.use((tx) => readRunInbox(tx, running.id, { machine: 'm1', run }));
      expect(inbox.stop).toBe(true);
      expect(inbox.stopMessage).toBe(stopped.stopMessageId);
      expect(inbox.messages).toHaveLength(2);
      expect((await board.use((tx) => getTask(tx, running.id))).inboxRead).toBe(true);

      expect(
        await refusal(
          board.use((tx) =>
            ackRunMessages(tx, running.id, { ids: [], stop: true }, { machine: 'm2', run }),
          ),
        ),
      ).toBe('forbidden');
      await board.use((tx) =>
        ackRunMessages(
          tx,
          running.id,
          { ids: inbox.messages.map((entry) => entry.id), stop: true },
          { machine: 'm1', run },
        ),
      );
      const after = await board.use((tx) => readRunInbox(tx, running.id, { machine: 'm1', run }));
      expect(after).toEqual({ stop: false, messages: [] });
      const delivered = (await board.notesOf(running.id)).filter((entry) => entry.deliveredAt);
      expect(delivered).toHaveLength(2);
    });

    it('[api-142] ack-messages also records the undelivered user notes of the task as delivered and leaves every other note alone', async () => {
      const board = await newBoard();
      const running = await board.running();
      const other = await board.running('m2');
      const run = running.runId!;
      const draft = (author: 'user' | 'agent' | 'system', pending = false) => ({
        author,
        kind: 'comment' as const,
        body: envelope(),
        by: 'owner',
        pending,
      });
      const add = (taskId: string, entry: ReturnType<typeof draft>) =>
        board.use((tx) => addNote(tx, taskId, entry));
      const comment = await add(running.id, draft('user'));
      const answer = await board.use((tx) =>
        addNote(tx, running.id, { ...draft('user'), kind: 'answer', answers: envelope() }),
      );
      const inbox = await add(running.id, draft('user', true));
      const agent = await add(running.id, draft('agent'));
      const system = await add(running.id, draft('system'));
      const foreign = await add(other.id, draft('user'));
      const earlier = await add(running.id, draft('user'));
      await board.use((tx) =>
        ackRunMessages(tx, running.id, { ids: [earlier.id], stop: false }, { machine: 'm1', run }),
      );
      const stamped = (await board.notesOf(running.id)).find(
        (entry) => entry.id === earlier.id,
      )?.deliveredAt;
      expect(stamped).toBeInstanceOf(Date);

      expect(
        await refusal(
          board.use((tx) =>
            ackRunMessages(
              tx,
              running.id,
              { ids: [comment.id], stop: false },
              { machine: 'm2', run },
            ),
          ),
        ),
      ).toBe('forbidden');
      await board.use((tx) =>
        ackRunMessages(
          tx,
          running.id,
          {
            ids: [comment.id, answer.id, inbox.id, agent.id, system.id, foreign.id, earlier.id],
            stop: false,
          },
          { machine: 'm1', run },
        ),
      );

      const notes = new Map((await board.notesOf(running.id)).map((entry) => [entry.id, entry]));
      for (const id of [comment.id, answer.id, inbox.id]) {
        expect(notes.get(id)).toMatchObject({ pending: false, deliveredAt: expect.any(Date) });
      }
      for (const id of [agent.id, system.id]) expect(notes.get(id)?.deliveredAt).toBeNull();
      expect(notes.get(earlier.id)?.deliveredAt).toEqual(stamped);
      const foreignNote = (await board.notesOf(other.id)).find((entry) => entry.id === foreign.id);
      expect(foreignNote?.deliveredAt).toBeNull();
    });

    it('[api-065] a stop that carried a message ends the run into a resume that gets the message, a plain stop ends in needs-me', async () => {
      const board = await newBoard();
      const withMessage = await board.running();
      await board.use((tx) =>
        updateTask(tx, withMessage.id, { sessionId: randomUUID() }, { machine: 'm1' }),
      );
      const run = withMessage.runId!;
      await board.use((tx) =>
        stopTask(tx, { id: withMessage.id, message: message('after the stop') }, user),
      );
      await board.use((tx) =>
        ackRunMessages(tx, withMessage.id, { ids: [], stop: true }, { machine: 'm1', run }),
      );
      const resumed = await board.use((tx) =>
        stoppedTask(tx, withMessage.id, message(), { machine: 'm1', run }),
      );
      expect(resumed).toMatchObject({ status: 'todo', next: 'resume', stopMessageId: null });

      const plain = await board.running();
      await board.use((tx) => stopTask(tx, { id: plain.id }, user));
      const stopped = await board.use((tx) =>
        stoppedTask(tx, plain.id, message(), { machine: 'm1', run: plain.runId! }),
      );
      expect(stopped.status).toBe('needs-me');
    });

    it('[api-065] stop on a resume that no worker picked up and on a wait takes the task off the agent', async () => {
      const board = await newBoard();
      const waiting = await board.running();
      await board.use((tx) =>
        waitTask(
          tx,
          waiting.id,
          { ...message(), wakeAt: new Date(Date.now() + 60 * MINUTE), check: false },
          { machine: 'm1', run: waiting.runId! },
        ),
      );
      expect((await board.use((tx) => stopTask(tx, { id: waiting.id }, user))).status).toBe(
        'backlog',
      );
      const answered = await board.running();
      await board.use((tx) =>
        updateTask(tx, answered.id, { sessionId: randomUUID() }, { machine: 'm1' }),
      );
      await board.use((tx) => failTask(tx, answered.id, message(), { machine: 'm1' }));
      await board.use((tx) =>
        replyToTask(tx, { id: answered.id, message: message(), resume: true }, user),
      );
      const resumed = await board.use((tx) => stopTask(tx, { id: answered.id }, user));
      expect(resumed.status).toBe('needs-me');
      const idle = await board.add();
      expect(await refusal(board.use((tx) => stopTask(tx, { id: idle.id }, user)))).toBe(
        'conflict',
      );
    });

    it('[api-065] a message that reaches a run that ends unread sends the task back to resume with it', async () => {
      const board = await newBoard();
      const running = await board.running();
      await board.use((tx) =>
        updateTask(tx, running.id, { sessionId: randomUUID() }, { machine: 'm1' }),
      );
      await board.use((tx) => readRunInbox(tx, running.id, { machine: 'm1', run: running.runId! }));
      await board.use((tx) => sendToTask(tx, { id: running.id, message: message() }, user));
      const ended = await board.use((tx) =>
        updateTask(tx, running.id, { status: 'needs-me' }, { machine: 'm1', run: running.runId! }),
      );
      expect(ended).toMatchObject({ status: 'todo', next: 'resume' });
    });

    it('[api-066] a heartbeat updates liveness, lane and borrowed only for the holding machine and run', async () => {
      const board = await newBoard();
      const running = await board.running();
      const beat = { lane: 'lane-a', borrowed: true };
      const old = new Date(Date.now() - 60 * MINUTE);
      await board.quiet(running.id, old);
      await board.use((tx) =>
        heartbeatTask(tx, running.id, beat, { machine: 'm2', run: running.runId! }),
      );
      await board.use((tx) =>
        heartbeatTask(tx, running.id, beat, { machine: 'm1', run: 'older-run-identifier' }),
      );
      const untouched = await board.use((tx) => getTask(tx, running.id));
      expect(untouched.lastActiveAt?.getTime()).toBe(old.getTime());
      expect(untouched.lane).toBeNull();
      await board.use((tx) =>
        heartbeatTask(tx, running.id, beat, { machine: 'm1', run: running.runId! }),
      );
      const beaten = await board.use((tx) => getTask(tx, running.id));
      expect(beaten).toMatchObject({ lane: 'lane-a', borrowed: true });
      expect(beaten.lastActiveAt!.getTime()).toBeGreaterThan(old.getTime());
      expect(
        await refusal(board.use((tx) => heartbeatTask(tx, 'missing', beat, { machine: 'm1' }))),
      ).toBe('not-found');
    });

    it('[api-154] a heartbeat reports a new placement, a new clock minute or nothing', async () => {
      const board = await newBoard();
      const running = await board.running();
      const caller = { machine: 'm1', run: running.runId! };
      const minute = Math.floor(Date.now() / MINUTE) * MINUTE;
      const beat = (lane: string, after: number, by = caller) =>
        board.use((tx) =>
          heartbeatTask(tx, running.id, { lane, borrowed: false }, by, new Date(minute + after)),
        );
      expect(await beat('lane-a', 0)).toBe('placement');
      expect(await beat('lane-a', MINUTE - 1)).toBeNull();
      expect(await beat('lane-a', MINUTE)).toBe('liveness');
      expect(await beat('lane-b', MINUTE)).toBe('placement');
      expect(await beat('lane-b', 2 * MINUTE, { machine: 'm1', run: 'older-run' })).toBeNull();
      await board.quiet(running.id, null);
      expect(await beat('lane-b', 2 * MINUTE)).toBe('liveness');
    });

    it('[api-067] pause puts the task back at the top of todo, fenced by machine and run', async () => {
      const board = await newBoard();
      const running = await board.running();
      expect(
        await refusal(
          board.use((tx) =>
            pauseTask(tx, running.id, message(), { machine: 'm2', run: running.runId! }),
          ),
        ),
      ).toBe('conflict');
      expect(
        await refusal(
          board.use((tx) =>
            pauseTask(tx, running.id, message(), { machine: 'm1', run: 'older-run-identifier' }),
          ),
        ),
      ).toBe('conflict');
      const paused = await board.use((tx) =>
        pauseTask(tx, running.id, message(), { machine: 'm1', run: running.runId! }),
      );
      expect(paused).toMatchObject({ status: 'todo', next: 'fresh', runId: null });
      expect(paused.pausedAt).not.toBeNull();
      expect(
        await refusal(board.use((tx) => pauseTask(tx, running.id, message(), { machine: 'm1' }))),
      ).toBe('conflict');
    });

    it('[api-067] fail moves a held run to needs-me and reports not applied for any other', async () => {
      const board = await newBoard();
      const running = await board.running();
      const wrong = await board.use((tx) =>
        failTask(tx, running.id, message(), { machine: 'm2', run: running.runId! }),
      );
      expect(wrong.applied).toBe(false);
      expect(wrong.row.status).toBe('running');
      const stale = await board.use((tx) =>
        failTask(tx, running.id, message(), { machine: 'm1', run: 'older-run-identifier' }),
      );
      expect(stale.applied).toBe(false);
      const failed = await board.use((tx) =>
        failTask(tx, running.id, message(), { machine: 'm1', run: running.runId! }),
      );
      expect(failed.applied).toBe(true);
      expect(failed.row.status).toBe('needs-me');
      const again = await board.use((tx) => failTask(tx, running.id, message(), { machine: 'm1' }));
      expect(again.applied).toBe(false);
    });

    it('[api-067] wait ends within 7 days, in the future, fenced by machine and run, and wake resumes it', async () => {
      const board = await newBoard();
      const running = await board.running();
      const run = running.runId!;
      const at = (ms: number) => new Date(Date.now() + ms);
      const wait = (wakeAt: Date, caller = { machine: 'm1', run }) =>
        board.use((tx) => waitTask(tx, running.id, { ...message(), wakeAt, check: true }, caller));
      expect(await refusal(wait(at(-MINUTE)))).toBe('bad-request');
      expect(await refusal(wait(at(7 * 24 * 60 * MINUTE + MINUTE)))).toBe('bad-request');
      expect(await refusal(wait(at(MINUTE), { machine: 'm2', run }))).toBe('conflict');
      expect(await refusal(wait(at(MINUTE), { machine: 'm1', run: 'older-run-identifier' }))).toBe(
        'conflict',
      );
      const waiting = await wait(at(7 * 24 * 60 * MINUTE - MINUTE));
      expect(waiting).toMatchObject({ status: 'waiting', waitCheck: true, runId: null });
      expect(waiting.wakeAt).not.toBeNull();

      const wrong = await board.use((tx) => wakeTask(tx, running.id, message(), { machine: 'm2' }));
      expect(wrong.applied).toBe(false);
      const woken = await board.use((tx) => wakeTask(tx, running.id, message(), { machine: 'm1' }));
      expect(woken.applied).toBe(true);
      expect(woken.row).toMatchObject({ status: 'todo', next: 'fresh', wakeAt: null });
      const second = await board.use((tx) =>
        wakeTask(tx, running.id, message(), { machine: 'm1' }),
      );
      expect(second.applied).toBe(false);
    });

    it('[api-068] ask stores the question note and moves a running task to needs-me for its machine and run only', async () => {
      const board = await newBoard();
      const running = await board.running();
      const run = running.runId!;
      const asked = { body: envelope(), questions: envelope(80) };
      expect(
        await refusal(board.use((tx) => askTask(tx, running.id, asked, { machine: 'm2', run }))),
      ).toBe('conflict');
      expect(
        await refusal(
          board.use((tx) =>
            askTask(tx, running.id, asked, { machine: 'm1', run: 'older-run-identifier' }),
          ),
        ),
      ).toBe('conflict');
      const question = await board.use((tx) =>
        askTask(tx, running.id, asked, { machine: 'm1', run }),
      );
      const after = await board.use((tx) => getTask(tx, running.id));
      expect(after).toMatchObject({ status: 'needs-me', openQuestionNoteId: question.id });
      expect(question).toMatchObject({
        kind: 'question',
        author: 'agent',
        questions: asked.questions,
      });
      expect(
        await refusal(board.use((tx) => askTask(tx, running.id, asked, { machine: 'm1', run }))),
      ).toBe('conflict');
    });

    it('[api-068] a proposal cannot ask', async () => {
      const board = await newBoard();
      const proposal = await board.add({ createdBy: 'agent' });
      expect(
        await refusal(
          board.use((tx) =>
            askTask(
              tx,
              proposal.id,
              { body: envelope(), questions: envelope() },
              { machine: 'm1' },
            ),
          ),
        ),
      ).toBe('forbidden');
    });

    const asking = async (board: Awaited<ReturnType<typeof newBoard>>) => {
      const running = await board.running();
      await board.use((tx) =>
        updateTask(tx, running.id, { sessionId: randomUUID() }, { machine: 'm1' }),
      );
      const question = await board.use((tx) =>
        askTask(
          tx,
          running.id,
          { body: envelope(), questions: envelope(80) },
          { machine: 'm1', run: running.runId! },
        ),
      );
      return { id: running.id, questionNoteId: question.id };
    };

    it('[api-069] answering the open question stores the answer and resumes the task at the top of todo', async () => {
      const board = await newBoard();
      const other = await board.add();
      const { id, questionNoteId } = await asking(board);
      expect(
        await refusal(
          board.use((tx) =>
            answerQuestion(
              tx,
              { id, questionNoteId: 'another', answers: envelope(), message: message() },
              user,
            ),
          ),
        ),
      ).toBe('conflict');
      const answered = await board.use((tx) =>
        answerQuestion(tx, { id, questionNoteId, answers: envelope(70), message: message() }, user),
      );
      expect(answered).toMatchObject({ status: 'todo', next: 'resume', openQuestionNoteId: null });
      const todo = await board.use((tx) => tx.select().from(task).where(eq(task.status, 'todo')));
      const ordered = todo.sort((a, b) => a.position - b.position).map((entry) => entry.id);
      expect(ordered.indexOf(id)).toBeLessThan(ordered.indexOf(other.id));
      const thread = await board.notesOf(id);
      expect(thread.find((entry) => entry.kind === 'answer')).toMatchObject({
        author: 'user',
        answers: envelope(70),
        questionNoteId,
        by: 'owner',
      });
      expect(
        await refusal(
          board.use((tx) =>
            answerQuestion(
              tx,
              { id, questionNoteId, answers: envelope(), message: message() },
              user,
            ),
          ),
        ),
      ).toBe('conflict');
    });

    it('[api-069] an answer is refused while the task is running', async () => {
      const board = await newBoard();
      const running = await board.running();
      expect(
        await refusal(
          board.use((tx) =>
            answerQuestion(
              tx,
              { id: running.id, questionNoteId: 'x', answers: envelope(), message: message() },
              user,
            ),
          ),
        ),
      ).toBe('conflict');
    });

    it('[api-069] dismissing the open question leaves the task in needs-me with nothing written to the thread', async () => {
      const board = await newBoard();
      const { id, questionNoteId } = await asking(board);
      const before = (await board.notesOf(id)).length;
      expect(
        await refusal(board.use((tx) => dismissQuestion(tx, { id, questionNoteId: 'another' }))),
      ).toBe('conflict');
      const dismissed = await board.use((tx) => dismissQuestion(tx, { id, questionNoteId }));
      expect(dismissed).toMatchObject({ status: 'needs-me', openQuestionNoteId: null });
      expect(await board.notesOf(id)).toHaveLength(before);
    });

    it('[api-069] a reply with resume goes to the top of todo, without resume only comments, and not while running', async () => {
      const board = await newBoard();
      await board.seedMachine('m1');
      const done = await board.add({ status: 'needs-me' });
      const comment = await board.use((tx) =>
        replyToTask(tx, { id: done.id, message: message(), resume: false }, user),
      );
      expect(comment.status).toBe('needs-me');
      const resumed = await board.use((tx) =>
        replyToTask(
          tx,
          { id: done.id, message: message(), resume: true },
          { by: 'owner', via: 'm1' },
        ),
      );
      expect(resumed).toMatchObject({ status: 'todo', next: 'fresh' });
      const thread = await board.notesOf(done.id);
      expect(thread.filter((entry) => entry.kind === 'comment')).toHaveLength(2);
      expect(thread.at(-1)?.viaMachineId).toBe('m1');
      expect(toThreadNote(thread.at(-1)!).by).toBe('m1');
      const running = await board.running();
      expect(
        await refusal(
          board.use((tx) =>
            replyToTask(tx, { id: running.id, message: message(), resume: true }, user),
          ),
        ),
      ).toBe('conflict');
    });

    it('[api-069] a message to a running agent waits as a pending note and elsewhere acts as a resuming reply', async () => {
      const board = await newBoard();
      const running = await board.running();
      const sent = await board.use((tx) =>
        sendToTask(tx, { id: running.id, message: message() }, user),
      );
      expect(sent.status).toBe('running');
      const pending = (await board.notesOf(running.id)).filter((entry) => entry.pending);
      expect(pending).toHaveLength(1);
      const idle = await board.add({ status: 'backlog' });
      const resumed = await board.use((tx) =>
        sendToTask(tx, { id: idle.id, message: message() }, user),
      );
      expect(resumed.status).toBe('todo');
    });

    it("[api-070] edit-prompt replaces title and input of the user's own never-claimed todo or backlog task and keeps the old text as a note", async () => {
      const board = await newBoard();
      const created = await board.add();
      const edit = { title: envelope(41), input: envelope(42), previous: message('old') };
      const edited = await board.use((tx) => editPrompt(tx, created.id, edit, user));
      expect(edited).toMatchObject({ title: edit.title, input: edit.input });
      const kept = (await board.notesOf(created.id)).at(-1);
      expect(kept).toMatchObject({ author: 'user', kind: 'event', body: edit.previous.body });

      const backlog = await board.add({ status: 'backlog' });
      expect((await board.use((tx) => editPrompt(tx, backlog.id, edit, user))).title).toBe(
        edit.title,
      );

      const proposal = await board.add({ createdBy: 'agent' });
      expect(await refusal(board.use((tx) => editPrompt(tx, proposal.id, edit, user)))).toBe(
        'forbidden',
      );
      const claimed = await board.running();
      expect(await refusal(board.use((tx) => editPrompt(tx, claimed.id, edit, user)))).toBe(
        'conflict',
      );
      const resumed = await board.add({ status: 'needs-me' });
      expect(await refusal(board.use((tx) => editPrompt(tx, resumed.id, edit, user)))).toBe(
        'conflict',
      );
      const closed = await board.add();
      await board.use((tx) => tx.update(task).set({ closed: true }).where(eq(task.id, closed.id)));
      expect(await refusal(board.use((tx) => editPrompt(tx, closed.id, edit, user)))).toBe(
        'conflict',
      );
      const withSession = await board.add();
      await board.use((tx) =>
        tx.update(task).set({ sessionId: randomUUID() }).where(eq(task.id, withSession.id)),
      );
      expect(await refusal(board.use((tx) => editPrompt(tx, withSession.id, edit, user)))).toBe(
        'conflict',
      );
    });

    const polishSetup = async (
      board: Awaited<ReturnType<typeof newBoard>>,
      parentExtra: Partial<NewTask> = { status: 'backlog' },
    ) => {
      const parent = await board.add(parentExtra);
      const child = await board.add({ parentId: parent.id, status: 'needs-me' });
      const post = (taskId: string, kind: 'polish' | 'comment' = 'polish') =>
        board.use((tx) =>
          addNote(tx, taskId, { author: 'agent', kind, body: envelope(), by: 'm1' }),
        );
      const polish = await post(child.id);
      const apply = (polishId = polish.id) => {
        const input = {
          id: parent.id,
          polishId,
          title: envelope(41),
          input: envelope(42),
          previous: message('old'),
        };
        return { input, done: board.use((tx) => applyPolish(tx, input, user, new Set())) };
      };
      const read = (id: string) => board.use((tx) => getTask(tx, id));
      const snapshot = async () => ({
        parent: await read(parent.id),
        child: await read(child.id),
        parentNotes: await board.notesOf(parent.id),
        childNotes: await board.notesOf(child.id),
      });
      return { parent, child, post, apply, read, snapshot };
    };

    it('[api-159] apply-polish rewrites a backlog or needs-me parent, keeps the old text as an event and marks the follow-up done', async () => {
      const board = await newBoard();
      for (const status of ['backlog', 'needs-me'] as const) {
        const setup = await polishSetup(board, { status });
        const { input, done } = setup.apply();
        expect(await done).toMatchObject({ title: input.title, input: input.input, status });
        expect((await board.notesOf(setup.parent.id)).at(-1)).toMatchObject({
          author: 'user',
          kind: 'event',
          body: input.previous.body,
        });
        expect((await setup.read(setup.child.id)).status).toBe('done');
      }
    });

    it('[api-159] apply-polish leaves a follow-up that is running, done or closed as it is', async () => {
      const board = await newBoard();

      const running = await polishSetup(board);
      const runningChild = await board.running('m1', { parentId: running.parent.id });
      const fromRun = await running.post(runningChild.id);
      await running.apply(fromRun.id).done;
      expect(await running.read(runningChild.id)).toMatchObject({
        status: 'running',
        runId: runningChild.runId,
      });

      for (const state of [{ status: 'done' as const }, { closed: true }]) {
        const setup = await polishSetup(board);
        await board.use((tx) => tx.update(task).set(state).where(eq(task.id, setup.child.id)));
        const before = await setup.snapshot();
        await setup.apply().done;
        const after = await setup.snapshot();
        expect(after.child).toEqual(before.child);
        expect(after.childNotes).toEqual(before.childNotes);
        expect(after.parentNotes).toHaveLength(before.parentNotes.length + 1);
      }
    });

    it('[api-159] apply-polish refuses and writes nothing', async () => {
      const board = await newBoard();
      const set = (id: string, values: Partial<typeof task.$inferInsert>) =>
        board.use((tx) => tx.update(task).set(values).where(eq(task.id, id)));
      const refused = async (
        setup: Awaited<ReturnType<typeof polishSetup>>,
        code: string,
        polishId?: string,
      ) => {
        const before = await setup.snapshot();
        expect(await refusal(setup.apply(polishId).done)).toBe(code);
        expect(await setup.snapshot()).toEqual(before);
      };

      const proposal = await polishSetup(board, { createdBy: 'agent' });
      await refused(proposal, 'forbidden');
      await set(proposal.parent.id, { proposed: false });
      await refused(proposal, 'forbidden');
      const scheduled = await polishSetup(board);
      await set(scheduled.parent.id, { scheduleId: 'nightly' });
      await refused(scheduled, 'conflict');
      await refused(await polishSetup(board, { status: 'todo' }), 'conflict');
      const closed = await polishSetup(board);
      await set(closed.parent.id, { closed: true });
      await refused(closed, 'conflict');

      const setup = await polishSetup(board);
      await refused(setup, 'not-found', randomUUID());
      const comment = await setup.post(setup.child.id, 'comment');
      await refused(setup, 'not-found', comment.id);
      const stranger = await board.add();
      const elsewhere = await setup.post(stranger.id);
      await refused(setup, 'bad-request', elsewhere.id);
    });

    it('[api-071] configure changes priority, model, effort, auto-done, icon, labels, lane and title', async () => {
      const board = await newBoard();
      const created = await board.add();
      const other = await board.add();
      const configured = await board.use((tx) =>
        configureTask(
          tx,
          created.id,
          {
            priority: 'high',
            model: 'opus',
            effort: 'max',
            lane: 'lane-b',
            autoDone: true,
            icon: envelope(41),
            labels: envelope(42),
            title: envelope(43),
          },
          user,
        ),
      );
      expect(configured).toMatchObject({
        priority: 'high',
        model: 'opus',
        effort: 'max',
        requestedLane: 'lane-b',
        autoDone: true,
        icon: envelope(41),
        labels: envelope(42),
        title: envelope(43),
      });
      expect(configured.position).toBeGreaterThan(other.position);
      const cleared = await board.use((tx) =>
        configureTask(tx, created.id, { model: null, effort: null, icon: null, lane: null }, user),
      );
      expect(cleared).toMatchObject({ model: null, effort: null, icon: null, requestedLane: null });
    });

    it('[api-071] configure moves the task to a directory of its project and drops its session', async () => {
      const board = await newBoard();
      await board.seedMachine('m1');
      const directoryId = await board.seedDirectory('m1');
      const created = await board.add();
      await board.use((tx) =>
        tx.update(task).set({ sessionId: randomUUID() }).where(eq(task.id, created.id)),
      );
      const placed = await board.use((tx) =>
        configureTask(tx, created.id, { place: { directoryId, machine: 'm1' } }, user),
      );
      expect(placed).toMatchObject({ directoryId, machine: 'm1', sessionId: null, next: 'fresh' });
      expect(
        await refusal(
          board.use((tx) =>
            configureTask(tx, created.id, { place: { directoryId, machine: 'm2' } }, user),
          ),
        ),
      ).toBe('bad-request');
      expect(
        await refusal(
          board.use((tx) =>
            configureTask(tx, created.id, { place: { directoryId: randomUUID() } }, user),
          ),
        ),
      ).toBe('not-found');
      const none = await board.use((tx) => configureTask(tx, created.id, { place: null }, user));
      expect(none).toMatchObject({ directoryId: null, machine: null });
    });

    it('[api-071] a running task refuses lane, directory and project changes and takes the other settings', async () => {
      const board = await newBoard();
      await board.seedMachine('m1');
      const directoryId = await board.seedDirectory('m1');
      const running = await board.running();
      expect(
        await refusal(board.use((tx) => configureTask(tx, running.id, { lane: 'lane-c' }, user))),
      ).toBe('conflict');
      expect(
        await refusal(
          board.use((tx) => configureTask(tx, running.id, { place: { directoryId } }, user)),
        ),
      ).toBe('conflict');
      expect(
        await refusal(
          board.use((tx) =>
            setTaskProject(tx, running.id, { projectId: board.projectId, directoryId: null }),
          ),
        ),
      ).toBe('conflict');
      const settled = await board.use((tx) =>
        configureTask(tx, running.id, { model: 'sonnet', autoDone: true }, user),
      );
      expect(settled).toMatchObject({ model: 'sonnet', autoDone: true, status: 'running' });
    });

    it('[api-071] project and directory change together, into a live project and one of its directories', async () => {
      const board = await newBoard();
      await board.seedMachine('m1');
      const second = randomUUID();
      const archived = randomUUID();
      await board.use((tx) =>
        tx.insert(project).values([
          { id: second, position: 1 },
          { id: archived, position: 2, archivedAt: new Date() },
        ]),
      );
      const inSecond = await board.seedDirectory('m1', second);
      const inDefault = await board.seedDirectory('m1');
      const created = await board.add();
      const moved = await board.use((tx) =>
        setTaskProject(tx, created.id, { projectId: second, directoryId: inSecond }),
      );
      expect(moved).toMatchObject({ projectId: second, directoryId: inSecond, machine: 'm1' });
      expect(
        await refusal(
          board.use((tx) =>
            setTaskProject(tx, created.id, { projectId: second, directoryId: inDefault }),
          ),
        ),
      ).toBe('not-found');
      expect(
        await refusal(
          board.use((tx) =>
            setTaskProject(tx, created.id, { projectId: archived, directoryId: null }),
          ),
        ),
      ).toBe('conflict');
      expect(
        await refusal(
          board.use((tx) =>
            setTaskProject(tx, created.id, { projectId: randomUUID(), directoryId: null }),
          ),
        ),
      ).toBe('not-found');
      const back = await board.use((tx) =>
        setTaskProject(tx, created.id, { projectId: board.projectId, directoryId: null }),
      );
      expect(back).toMatchObject({ projectId: board.projectId, directoryId: null, machine: null });
    });

    it('[api-072] fork creates a todo task that forks the parent session on the parent machine', async () => {
      const board = await newBoard();
      await board.seedMachine('m1');
      const directoryId = await board.seedDirectory('m1');
      const parent = await board.add({
        directoryId,
        model: 'opus',
        effort: 'high',
        lane: 'lane-d',
      });
      const fork = {
        id: 'fork-1',
        parentId: parent.id,
        title: envelope(),
        input: envelope(),
        directoryId,
      };
      expect(await refusal(board.use((tx) => forkTask(tx, fork)))).toBe('conflict');
      await board.use((tx) =>
        tx.update(task).set({ sessionId: randomUUID() }).where(eq(task.id, parent.id)),
      );
      expect(await refusal(board.use((tx) => forkTask(tx, { ...fork, directoryId: null })))).toBe(
        'bad-request',
      );
      expect(await refusal(board.use((tx) => forkTask(tx, { ...fork, agent: envelope() })))).toBe(
        'bad-request',
      );
      const { task: forked } = await board.use((tx) => forkTask(tx, fork));
      expect(forked).toMatchObject({
        status: 'todo',
        forkOf: parent.id,
        parentId: parent.id,
        machine: 'm1',
        directoryId,
        model: 'opus',
        effort: 'high',
        requestedLane: 'lane-d',
        createdBy: 'user',
      });
      expect(forked.sessionId).toBeNull();
      expect((await board.use((tx) => getTask(tx, parent.id))).status).toBe('todo');
      const detail = await board.use((tx) => taskDetail(tx, parent.id));
      expect(detail.followUps.map((entry) => entry.id)).toEqual(['fork-1']);
    });

    it('[api-164] the same fork sent twice makes one fork', async () => {
      const board = await newBoard();
      await board.seedMachine('m1');
      const parent = await board.running();
      await board.use((tx) =>
        tx.update(task).set({ sessionId: randomUUID() }).where(eq(task.id, parent.id)),
      );
      const fork = {
        id: 'twice',
        parentId: parent.id,
        title: envelope(),
        input: envelope(),
        directoryId: parent.directoryId,
      };
      const first = await board.use((tx) => forkTask(tx, fork));
      const again = await board.use((tx) => forkTask(tx, fork));
      expect([first.created, again.created]).toEqual([true, false]);
      expect(again.task.id).toBe('twice');
      const detail = await board.use((tx) => taskDetail(tx, parent.id));
      expect(detail.followUps.map((entry) => entry.id)).toEqual(['twice']);
    });

    it('[api-145] a proposal the claim refuses is claimed once the owner turns the switch of its parent on', async () => {
      const board = await newBoard();
      const parent = await board.running();
      const input = envelope(70);
      const proposal = await board.add({ createdBy: 'agent', parentId: parent.id, input });
      expect(await refusal(board.use((tx) => claimTask(tx, proposal.id, 'm1')))).toBe('conflict');
      await board.use((tx) => configureTask(tx, parent.id, { startsFollowUps: true }, user));
      const claimed = await board.use((tx) => claimTask(tx, proposal.id, 'm1'));
      expect(claimed).toMatchObject({ status: 'running', createdBy: 'agent', input });
    });

    it('[api-145] the switch reaches the whole descent, starting every open proposal in Backlog and nothing else', async () => {
      const board = await newBoard();
      await board.seedMachine('m1');
      const directoryId = await board.seedDirectory('m1');
      const root = await board.add();
      const under = (parentId: string, extra: Partial<NewTask> = {}) =>
        board.add({ createdBy: 'agent', parentId, ...extra });
      const first = await under(root.id, { directoryId });
      const second = await under(first.id);
      const third = await under(second.id);
      const discarded = await under(root.id);
      await board.use((tx) => setTaskClosed(tx, discarded.id, true, user));
      const own = await board.add({ parentId: root.id, status: 'backlog' });
      const rows = async () =>
        new Map(
          (await board.use((tx) => listTasks(tx, { all: true }))).map((row) => [row.id, row]),
        );
      const started = async (id: string) =>
        (await board.notesOf(id))
          .map((entry) => entry.body)
          .filter((body) => body.startsWith('Follow-up '));

      const touched = new Set<string>();
      await board.use((tx) => configureTask(tx, root.id, { startsFollowUps: true }, user, touched));

      const after = await rows();
      expect([...after.values()].map((row) => row.startsFollowUps)).toEqual(Array(6).fill(true));
      for (const id of [first.id, second.id, third.id])
        expect(after.get(id)).toMatchObject({
          status: 'todo',
          proposed: false,
          autoDone: true,
          createdBy: 'agent',
          movedBy: 'user',
        });
      expect(after.get(first.id)).toMatchObject({ machine: 'm1', input: first.input });
      expect(after.get(discarded.id)).toMatchObject({
        status: 'backlog',
        proposed: true,
        autoDone: false,
      });
      expect(after.get(own.id)).toMatchObject({ status: 'backlog', autoDone: false });
      expect(after.get(root.id)).toMatchObject({ status: 'todo', autoDone: false });
      expect(await started(root.id)).toEqual([`Follow-up ${first.id} started by itself.`]);
      expect(await started(first.id)).toEqual([`Follow-up ${second.id} started by itself.`]);
      expect(await started(second.id)).toEqual([`Follow-up ${third.id} started by itself.`]);
      expect((await board.notesOf(first.id)).map((entry) => entry.body)).toContain(
        'Moved from backlog to todo.',
      );
      expect([...touched]).toEqual([board.projectId]);

      const settled = [...after.values()].map((row) => ({ ...row, updatedAt: null }));
      await board.use((tx) => configureTask(tx, root.id, { startsFollowUps: false }, user));
      expect([...(await rows()).values()].map((row) => ({ ...row, updatedAt: null }))).toEqual(
        settled.map((row) => ({ ...row, startsFollowUps: false })),
      );
    });

    it.skipIf(target.name !== 'postgres').each([
      { on: false, expected: { startsFollowUps: false, proposed: false, status: 'todo' } },
      { on: true, expected: { startsFollowUps: true, proposed: false, status: 'todo' } },
    ])(
      '[api-145] a follow-up being created under a descendant while the switch is set to $on ends with that switch',
      async ({ on, expected }) => {
        const board = await newBoard();
        const root = await board.add({ startsFollowUps: !on });
        const below = await board.running('m1', { parentId: root.id, startsFollowUps: !on });
        let release: () => void = () => undefined;
        const held = new Promise<void>((resolve) => {
          release = resolve;
        });
        let inserted: () => void = () => undefined;
        const created = new Promise<void>((resolve) => {
          inserted = resolve;
        });
        const creating = board.use(async (tx) => {
          await createTask(
            tx,
            {
              id: 'racing',
              title: envelope(),
              input: envelope(),
              createdBy: 'agent',
              parentId: below.id,
            },
            { caller: { machine: 'm1', run: below.runId! } },
          );
          inserted();
          await held;
        });
        await created;
        const configuring = board.use((tx) =>
          configureTask(tx, root.id, { startsFollowUps: on }, user),
        );
        const blocked = async () =>
          (
            await board.use((tx) =>
              rowsOf(
                tx,
                sql`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`,
              ),
            )
          ).length > 0;
        await expect.poll(blocked, { timeout: 5_000 }).toBe(true);
        release();
        await Promise.all([creating, configuring]);
        expect(await board.use((tx) => getTask(tx, 'racing'))).toMatchObject(expected);
      },
    );

    it('[api-072] a started follow-up with a session can be forked', async () => {
      const board = await newBoard();
      const parent = await board.running('m1', { startsFollowUps: true });
      const directoryId = parent.directoryId!;
      const { task: followUp } = await board.use((tx) =>
        createTask(
          tx,
          {
            id: 'followup',
            title: envelope(),
            input: envelope(),
            createdBy: 'agent',
            parentId: parent.id,
            directoryId,
          },
          { caller: { machine: 'm1', run: parent.runId! } },
        ),
      );
      await board.use((tx) =>
        tx.update(task).set({ sessionId: randomUUID() }).where(eq(task.id, followUp.id)),
      );
      const { task: forked } = await board.use((tx) =>
        forkTask(tx, {
          id: 'forked',
          parentId: followUp.id,
          title: envelope(),
          input: envelope(),
          directoryId,
        }),
      );
      expect(forked).toMatchObject({ status: 'todo', forkOf: followUp.id });
    });

    it('[api-072] fork is refused for a proposal, a closed parent and an agent mismatch', async () => {
      const board = await newBoard();
      const proposal = await board.add({ createdBy: 'agent' });
      const fork = (parentId: string) => ({
        id: `fork-${parentId}`,
        parentId,
        title: envelope(),
        input: envelope(),
        directoryId: null,
      });
      expect(await refusal(board.use((tx) => forkTask(tx, fork(proposal.id))))).toBe('forbidden');
      const closed = await board.add();
      await board.use((tx) =>
        tx
          .update(task)
          .set({ closed: true, sessionId: randomUUID(), machine: 'm1' })
          .where(eq(task.id, closed.id)),
      );
      expect(await refusal(board.use((tx) => forkTask(tx, fork(closed.id))))).toBe('conflict');
      const withAgent = await board.add({ agent: envelope() });
      await board.use((tx) =>
        tx
          .update(task)
          .set({ sessionId: randomUUID(), machine: 'm1' })
          .where(eq(task.id, withAgent.id)),
      );
      expect(await refusal(board.use((tx) => forkTask(tx, fork(withAgent.id))))).toBe(
        'bad-request',
      );
      const { task: sameAgent } = await board.use((tx) =>
        forkTask(tx, { ...fork(withAgent.id), agent: envelope(50) }),
      );
      expect(sameAgent.agent).toBe(envelope(50));
    });

    it('[api-073] a task holds up to 20 PRs and setting states changes only states', async () => {
      const board = await newBoard();
      const created = await board.add();
      for (let index = 0; index < 20; index += 1)
        await board.use((tx) => addTaskPr(tx, created.id, envelope(40 + index)));
      expect(await refusal(board.use((tx) => addTaskPr(tx, created.id, envelope(61))))).toBe(
        'bad-request',
      );
      const listed = (await board.use((tx) => taskDetail(tx, created.id))).task.prs;
      expect(listed).toHaveLength(20);
      const before = await board.use((tx) => getTask(tx, created.id));
      await board.use((tx) =>
        setTaskPrStates(tx, created.id, {
          prompt: 'open',
          prs: [
            { id: listed[0]!.id, state: 'merged' },
            { id: 'not-a-row-of-this-task', state: 'closed' },
          ],
        }),
      );
      const after = await board.use((tx) => taskDetail(tx, created.id));
      expect(after.task.prs.map((entry) => [entry.pr, entry.state])).toEqual(
        listed.map((entry, index) => [entry.pr, index === 0 ? 'merged' : null]),
      );
      expect(after.task.promptPrState).toBe('open');
      expect((await board.use((tx) => getTask(tx, created.id))).updatedAt).toEqual(
        before.updatedAt,
      );

      await board.use((tx) => removeTaskPr(tx, created.id, listed[1]!.id));
      await board.use((tx) => removeTaskPr(tx, created.id, listed[1]!.id));
      expect((await board.use((tx) => taskDetail(tx, created.id))).task.prs).toHaveLength(19);
      await board.use((tx) => addTaskPr(tx, created.id, envelope(70)));
    });

    it('[api-074] watches are written and acknowledged only by the task machine and the user can stop one', async () => {
      const board = await newBoard();
      const running = await board.running();
      const watches = envelope(90);
      expect(await refusal(board.use((tx) => setTaskWatches(tx, running.id, watches, 'm2')))).toBe(
        'conflict',
      );
      await board.use((tx) => setTaskWatches(tx, running.id, watches, 'm1'));
      expect((await board.use((tx) => getTask(tx, running.id))).watches).toBe(watches);

      const watchId = 'a1b2c3d4e5f60718';
      const stopping = await board.use((tx) => stopTaskWatch(tx, running.id, watchId));
      expect(stopping.watchStops).toEqual([watchId]);
      expect((await board.use((tx) => stopTaskWatch(tx, running.id, watchId))).watchStops).toEqual([
        watchId,
      ]);
      expect(await refusal(board.use((tx) => ackWatchStops(tx, running.id, [watchId], 'm2')))).toBe(
        'conflict',
      );
      await board.use((tx) => ackWatchStops(tx, running.id, [watchId, 'ffffffffffffffff'], 'm1'));
      expect((await board.use((tx) => getTask(tx, running.id))).watchStops).toEqual([]);

      await board.use((tx) => setTaskWatches(tx, running.id, null, 'm1'));
      expect((await board.use((tx) => getTask(tx, running.id))).watches).toBeNull();

      const unplaced = await board.add();
      expect(await refusal(board.use((tx) => stopTaskWatch(tx, unplaced.id, watchId)))).toBe(
        'conflict',
      );
    });

    it('[api-074] finishing a task clears its watches and stop requests', async () => {
      const board = await newBoard();
      const running = await board.running();
      await board.use((tx) => setTaskWatches(tx, running.id, envelope(90), 'm1'));
      await board.use((tx) => stopTaskWatch(tx, running.id, 'a1b2c3d4e5f60718'));
      const done = await board.use((tx) =>
        updateTask(tx, running.id, { status: 'needs-me' }, { machine: 'm1', run: running.runId! }),
      );
      expect(done.watches).toBe(envelope(90));
      const finished = await board.use((tx) =>
        updateTask(tx, running.id, { status: 'done' }, { machine: 'm1' }),
      );
      expect(finished).toMatchObject({ watches: null, watchStops: [] });
      expect(
        await refusal(board.use((tx) => stopTaskWatch(tx, running.id, 'a1b2c3d4e5f60718'))),
      ).toBe('conflict');
    });

    it('[api-064] the task detail carries the thread in order, its follow-ups and its parent', async () => {
      const board = await newBoard();
      const parent = await board.add();
      const child = await board.add({ parentId: parent.id });
      await board.use((tx) =>
        replyToTask(tx, { id: child.id, message: message(), resume: false }, user),
      );
      const detail = await board.use((tx) => taskDetail(tx, child.id));
      expect(detail.parent?.id).toBe(parent.id);
      expect(detail.thread.map((entry) => [entry.author, entry.by])).toEqual([['user', 'owner']]);
      const above = await board.use((tx) => taskDetail(tx, parent.id));
      expect(above.followUps.map((entry) => entry.id)).toEqual([child.id]);
      expect(above.parent).toBeNull();
      expect(await refusal(board.use((tx) => taskDetail(tx, 'missing')))).toBe('not-found');
      const rows = await board.use((tx) =>
        tx.select({ id: note.id }).from(note).where(eq(note.taskId, child.id)),
      );
      expect(rows).toHaveLength(1);
    });

    const snapshot = async (board: Awaited<ReturnType<typeof newBoard>>, id: string) => ({
      row: await board.use((tx) => getTask(tx, id)),
      notes: await board.notesOf(id),
    });

    const unchangedBy = async <T>(
      board: Awaited<ReturnType<typeof newBoard>>,
      id: string,
      repeat: () => Promise<T>,
    ): Promise<T> => {
      const before = await snapshot(board, id);
      const answer = await repeat();
      expect(await snapshot(board, id)).toEqual(before);
      return answer;
    };

    const commentsOf = async (board: Awaited<ReturnType<typeof newBoard>>, id: string) =>
      (await board.notesOf(id)).filter((entry) => entry.author === 'user');

    const sessionRun = async (board: Awaited<ReturnType<typeof newBoard>>) => {
      const running = await board.running();
      await board.use((tx) =>
        updateTask(tx, running.id, { sessionId: randomUUID() }, { machine: 'm1' }),
      );
      return { id: running.id, run: running.runId! };
    };

    const draftOf = (id: string) => ({ id, message: message(), noteId: randomUUID() });

    it('[api-172] a comment sent twice is one note with the id of the request', async () => {
      const board = await newBoard();
      const { id } = await board.add({ status: 'needs-me' });
      const comment = { ...draftOf(id), resume: false };
      await board.use((tx) => replyToTask(tx, comment, user));
      await unchangedBy(board, id, () => board.use((tx) => replyToTask(tx, comment, user)));
      expect((await commentsOf(board, id)).map((entry) => entry.id)).toEqual([comment.noteId]);
    });

    it('[api-172] a resuming reply sent again resumes once, also after a claim and after the run ended', async () => {
      const board = await newBoard();
      const { id } = await board.add({ status: 'needs-me' });
      await board.add();
      const reply = { ...draftOf(id), resume: true };
      const again = () =>
        unchangedBy(board, id, () => board.use((tx) => replyToTask(tx, reply, user)));
      await board.use((tx) => replyToTask(tx, reply, user));
      expect((await again()).status).toBe('todo');
      await board.use((tx) => claimTask(tx, id, 'm1'));
      expect((await again()).status).toBe('running');
      await board.use((tx) => failTask(tx, id, message(), { machine: 'm1' }));
      expect((await again()).status).toBe('needs-me');
      expect(await commentsOf(board, id)).toHaveLength(1);
    });

    it('[api-172] a send to a running agent sent twice leaves one message in the run inbox', async () => {
      const board = await newBoard();
      const { id, run } = await sessionRun(board);
      const send = draftOf(id);
      await board.use((tx) => sendToTask(tx, send, user));
      await unchangedBy(board, id, () => board.use((tx) => sendToTask(tx, send, user)));
      const inbox = await board.use((tx) => readRunInbox(tx, id, { machine: 'm1', run }));
      expect(inbox.messages.map((entry) => entry.id)).toEqual([send.noteId]);
    });

    it('[api-172] a send the run got stays one note when it comes again as a send or a resuming reply', async () => {
      const board = await newBoard();
      const { id, run } = await sessionRun(board);
      const send = draftOf(id);
      await board.use((tx) => sendToTask(tx, send, user));
      await board.use((tx) =>
        ackRunMessages(tx, id, { ids: [send.noteId], stop: false }, { machine: 'm1', run }),
      );
      await board.use((tx) => updateTask(tx, id, { status: 'needs-me' }, { machine: 'm1', run }));
      const sent = await unchangedBy(board, id, () =>
        board.use((tx) => sendToTask(tx, send, user)),
      );
      expect(sent.status).toBe('needs-me');
      const replied = await unchangedBy(board, id, () =>
        board.use((tx) => replyToTask(tx, { ...send, resume: true }, user)),
      );
      expect(replied.status).toBe('needs-me');
      expect(await commentsOf(board, id)).toHaveLength(1);
    });

    it('[api-172] a stop with a message sent twice while the run is on writes one note', async () => {
      const board = await newBoard();
      const { id } = await sessionRun(board);
      const stop = draftOf(id);
      await board.use((tx) => stopTask(tx, stop, user));
      const again = await unchangedBy(board, id, () => board.use((tx) => stopTask(tx, stop, user)));
      expect(again.stopMessageId).toBe(stop.noteId);
      expect(await commentsOf(board, id)).toHaveLength(1);
    });

    it('[api-172] a stop sent again after the run stopped into a queued resume leaves it queued', async () => {
      const board = await newBoard();
      const { id, run } = await sessionRun(board);
      const stop = draftOf(id);
      await board.use((tx) => stopTask(tx, stop, user));
      await board.use((tx) => stoppedTask(tx, id, message(), { machine: 'm1', run }));
      const again = await unchangedBy(board, id, () => board.use((tx) => stopTask(tx, stop, user)));
      expect(again).toMatchObject({ status: 'todo', next: 'resume' });
      expect(await commentsOf(board, id)).toHaveLength(1);
    });

    const park = async (board: Awaited<ReturnType<typeof newBoard>>) => {
      const { id, run } = await sessionRun(board);
      const wakeAt = new Date(Date.now() + 60 * MINUTE);
      await board.use((tx) =>
        waitTask(tx, id, { ...message(), wakeAt, check: false }, { machine: 'm1', run }),
      );
      return id;
    };

    const queueResume = async (board: Awaited<ReturnType<typeof newBoard>>) => {
      const { id } = await sessionRun(board);
      await board.use((tx) => failTask(tx, id, message(), { machine: 'm1' }));
      await board.use((tx) => replyToTask(tx, { id, message: message(), resume: true }, user));
      return id;
    };

    it('[api-186] a stop with a message on a waiting task writes it once and resumes with it', async () => {
      const board = await newBoard();
      const id = await park(board);
      const stop = draftOf(id);
      const stopped = await board.use((tx) => stopTask(tx, stop, user));
      expect(stopped).toMatchObject({ status: 'todo', next: 'resume', wakeAt: null });
      const comments = await commentsOf(board, id);
      expect(comments).toMatchObject([{ id: stop.noteId, kind: 'comment', pending: false }]);
    });

    it('[api-186] a stop with a message on a queued resume adds it once and leaves the task queued', async () => {
      const board = await newBoard();
      const id = await queueResume(board);
      const earlier = await commentsOf(board, id);
      const stop = draftOf(id);
      const stopped = await board.use((tx) => stopTask(tx, stop, user));
      expect(stopped).toMatchObject({ status: 'todo', next: 'resume' });
      expect((await commentsOf(board, id)).map((entry) => entry.id)).toEqual([
        ...earlier.map((entry) => entry.id),
        stop.noteId,
      ]);
    });

    it('[api-186] a stop with a message sent again writes, moves and resumes nothing', async () => {
      const board = await newBoard();
      for (const id of [await park(board), await queueResume(board)]) {
        const stop = draftOf(id);
        await board.use((tx) => stopTask(tx, stop, user));
        await unchangedBy(board, id, () => board.use((tx) => stopTask(tx, stop, user)));
      }
    });

    it('[api-186] a stop with a message on any other task that is not running is a conflict that writes nothing', async () => {
      const board = await newBoard();
      const fresh = await board.add();
      const done = await board.add();
      await board.use((tx) => markTaskDone(tx, done.id, user));
      const closed = await queueResume(board);
      await board.use((tx) => setTaskClosed(tx, closed, true, user));
      const refused = {
        needsMe: (await board.add({ status: 'needs-me' })).id,
        backlog: (await board.add({ status: 'backlog' })).id,
        done: done.id,
        fresh: fresh.id,
        closed,
      };
      for (const id of Object.values(refused))
        await unchangedBy(board, id, async () =>
          expect(await refusal(board.use((tx) => stopTask(tx, draftOf(id), user)))).toBe(
            'conflict',
          ),
        );
    });

    it('[api-173] a note id held by another task or another author is a conflict that writes nothing', async () => {
      const board = await newBoard();
      const { id } = await board.add({ status: 'needs-me' });
      const other = await board.add({ status: 'needs-me' });
      const draft = { body: envelope(), by: 'owner' };
      const elsewhere = await board.use((tx) =>
        addNote(tx, other.id, { ...draft, author: 'user', kind: 'comment' }),
      );
      const agent = await board.use((tx) =>
        addNote(tx, id, { ...draft, author: 'agent', kind: 'comment' }),
      );
      const answer = await board.use((tx) =>
        addNote(tx, id, { ...draft, author: 'user', kind: 'answer', answers: envelope() }),
      );
      for (const taken of [elsewhere, agent, answer])
        await unchangedBy(board, id, async () =>
          expect(
            await refusal(
              board.use((tx) =>
                replyToTask(tx, { id, message: message(), resume: true, noteId: taken.id }, user),
              ),
            ),
          ).toBe('conflict'),
        );
    });

    it('[api-173] the same note id of two owners gives each a note of its own', async () => {
      const noteId = randomUUID();
      for (const board of [await newBoard(), await newBoard()]) {
        const { id } = await board.add({ status: 'needs-me' });
        await board.use((tx) =>
          replyToTask(tx, { id, message: message(), resume: false, noteId }, user),
        );
        expect((await commentsOf(board, id)).map((entry) => entry.id)).toEqual([noteId]);
      }
    });

    it('[api-174] the same text sent twice without a note id is two notes', async () => {
      const board = await newBoard();
      const { id } = await board.add({ status: 'needs-me' });
      const comment = { id, message: message(), resume: false };
      await board.use((tx) => replyToTask(tx, comment, user));
      await board.use((tx) => replyToTask(tx, comment, user));
      expect(await commentsOf(board, id)).toHaveLength(2);
    });

    it('[api-175] a wake sent again is applied once, and the add-note that follows it writes nothing', async () => {
      const board = await newBoard();
      const { id, run } = await sessionRun(board);
      const caller = { machine: 'm1' };
      const noteId = randomUUID();
      await board.use((tx) =>
        waitTask(
          tx,
          id,
          { ...message(), wakeAt: new Date(Date.now() + 60 * MINUTE), check: false },
          { ...caller, run },
        ),
      );
      const wake = () => board.use((tx) => wakeTask(tx, id, message(), caller, noteId));
      expect((await wake()).applied).toBe(true);
      expect((await unchangedBy(board, id, wake)).applied).toBe(true);
      await board.use((tx) => claimTask(tx, id, 'm1'));
      expect(await unchangedBy(board, id, wake)).toMatchObject({
        applied: true,
        row: { status: 'running' },
      });
      await unchangedBy(board, id, () =>
        board.use((tx) =>
          addMachineNote(tx, id, { ...message(), author: 'system', noteId }, caller),
        ),
      );
      const written = (await board.notesOf(id)).filter((entry) => entry.id === noteId);
      expect(written.map((entry) => entry.kind)).toEqual(['event']);

      const comment = { ...draftOf(id), resume: false };
      await board.use((tx) => replyToTask(tx, comment, user));
      await unchangedBy(board, id, async () =>
        expect(
          await refusal(board.use((tx) => wakeTask(tx, id, message(), caller, comment.noteId))),
        ).toBe('conflict'),
      );
    });

    it('[api-176] an add-note sent again writes one note, and a note id of another author or kind is a conflict', async () => {
      const board = await newBoard();
      const { id } = await board.add({ status: 'needs-me' });
      const caller = { machine: 'm1' };
      const add = (input: Parameters<typeof addMachineNote>[2]) =>
        board.use((tx) => addMachineNote(tx, id, input, caller));
      const system = { ...message(), author: 'system', noteId: randomUUID() } as const;
      const agent = { ...message(), author: 'agent', noteId: randomUUID() } as const;
      const polish = { ...message(), kind: 'polish', noteId: randomUUID() } as const;
      for (const input of [system, agent, polish]) {
        await add(input);
        await unchangedBy(board, id, () => add(input));
      }
      const comment = { ...draftOf(id), resume: false };
      await board.use((tx) => replyToTask(tx, comment, user));
      const taken = [
        { ...agent, noteId: comment.noteId },
        { ...polish, noteId: agent.noteId },
      ];
      for (const input of taken)
        await unchangedBy(board, id, async () =>
          expect(await refusal(add(input))).toBe('conflict'),
        );
      expect((await board.notesOf(id)).map((entry) => entry.id)).toHaveLength(4);
    });

    it('[api-175] a wake sent again after the run parked the task anew leaves it waiting with one note', async () => {
      const board = await newBoard();
      const { id, run } = await sessionRun(board);
      const caller = { machine: 'm1' };
      const noteId = randomUUID();
      const park = (inRun: string) =>
        board.use((tx) =>
          waitTask(
            tx,
            id,
            { ...message(), wakeAt: new Date(Date.now() + 60 * MINUTE), check: false },
            { ...caller, run: inRun },
          ),
        );
      const wake = () => board.use((tx) => wakeTask(tx, id, message(), caller, noteId));
      await park(run);
      await wake();
      await park((await board.use((tx) => claimTask(tx, id, 'm1'))).runId!);
      expect(await unchangedBy(board, id, wake)).toMatchObject({
        applied: true,
        row: { status: 'waiting' },
      });
      expect((await board.notesOf(id)).filter((entry) => entry.id === noteId)).toHaveLength(1);
    });

    it('[api-175] a wake with a note id on a task that is not waiting is not applied and writes nothing', async () => {
      const board = await newBoard();
      const { id } = await board.add({ status: 'needs-me' });
      const answer = await unchangedBy(board, id, () =>
        board.use((tx) => wakeTask(tx, id, message(), { machine: 'm1' }, randomUUID())),
      );
      expect(answer.applied).toBe(false);
    });

    it('[api-175] [api-176] the id of a question or of a note of another task is a conflict for a wake and an add-note', async () => {
      const board = await newBoard();
      const { id, run } = await sessionRun(board);
      const caller = { machine: 'm1' };
      const question = await board.use((tx) =>
        askTask(tx, id, { body: envelope(), questions: envelope() }, { ...caller, run }),
      );
      const other = await board.add({ status: 'needs-me' });
      const elsewhere = randomUUID();
      await board.use((tx) =>
        addMachineNote(tx, other.id, { ...message(), author: 'system', noteId: elsewhere }, caller),
      );
      for (const noteId of [question.id, elsewhere]) {
        const requests = [
          () => board.use((tx) => wakeTask(tx, id, message(), caller, noteId)),
          () =>
            board.use((tx) =>
              addMachineNote(tx, id, { ...message(), author: 'system', noteId }, caller),
            ),
        ];
        for (const request of requests)
          await unchangedBy(board, id, async () =>
            expect(await refusal(request())).toBe('conflict'),
          );
      }
    });

    it('[api-174] the same add-note sent twice without a note id is two notes', async () => {
      const board = await newBoard();
      const { id } = await board.add({ status: 'needs-me' });
      const note = { ...message(), author: 'system' } as const;
      const add = () => board.use((tx) => addMachineNote(tx, id, note, { machine: 'm1' }));
      await add();
      await add();
      expect((await board.notesOf(id)).filter((entry) => entry.author === 'system')).toHaveLength(
        2,
      );
    });
  });
});
