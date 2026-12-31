import type { HandlerSet } from '../http/handler.js';
import { ApiError } from '../errors.js';
import { addSchedule, draftOfRepeating, isRepeating } from '../modules/scheduling/index.js';
import { contractOf } from './request-contract.js';
import { taskWriter } from './task-writer.js';
import {
  claimTask,
  createTask,
  getTask,
  onlyKnown,
  requireKnown,
  TASK_VOCABULARY,
  type Vocabulary,
  leaveOutInput,
  listTasks,
  markProposalsSeen,
  moveTask,
  presentListItems,
  presentUiTasks,
  presentWireTasks,
  updateTask,
  withEngines,
} from '../modules/tasks/index.js';

const CREATE_STATUS = { now: 'todo', backlog: 'backlog', hold: 'needs-me' } as const;

export const isTrue = (value: unknown): boolean => value === true || value === 'true';

const dateOf = (value: string | null | undefined): Date | null | undefined =>
  value == null ? (value as null | undefined) : new Date(value);

export const createTaskHandlers =
  (vocabulary: Vocabulary): HandlerSet =>
  ({ services, config, clock }) => {
    const { database } = services;
    const { scheduling } = config;
    const write = taskWriter(services);
    return {
      'machine.list-tasks': ({ input, principal, request }) =>
        database.withOwner(principal.owner, async (tx) => {
          const rows = await listTasks(tx, {
            all: input.all,
            projectId: input.projectId,
            withoutInput: input.withoutInput,
          });
          const wires = await presentWireTasks(tx, rows);
          return {
            tasks: leaveOutInput(
              onlyKnown(
                vocabulary,
                contractOf(request),
                input.withEngine === true ? withEngines(wires, rows) : wires,
              ),
              input.withoutInput === true,
            ),
          };
        }),

      'machine.get-task': ({ input, principal, request }) =>
        database.withOwner(principal.owner, async (tx) => {
          const row = await getTask(tx, input.id);
          const [wire] = await presentWireTasks(tx, [row]);
          requireKnown(vocabulary, contractOf(request), [wire!]);
          return {
            ...wire!,
            ...(input.withFollowUpStart === true ? { startsFollowUps: row.startsFollowUps } : {}),
            ...(input.withEngine === true ? { engine: row.engine } : {}),
          };
        }),

      'machine.add-task': ({ input, principal }) =>
        write(principal.owner, async (tx, touched, unchanged) => {
          const { notBefore, run, ...draft } = input;
          const { task, created } = await createTask(
            tx,
            {
              ...draft,
              ...(notBefore === undefined ? {} : { notBefore: new Date(notBefore) }),
            },
            { caller: { machine: principal.machineId, run } },
          );
          if (!created) unchanged();
          if (task.parentId !== null && !task.proposed && task.createdBy === 'agent')
            touched.add((await getTask(tx, task.parentId)).projectId);
          const [wire] = await presentWireTasks(tx, [task]);
          return { task: wire!, created };
        }),

      'machine.update-task': ({ input, principal }) =>
        write(principal.owner, async (tx) => {
          const { id, run, notBefore, ...patch } = input;
          const row = await updateTask(
            tx,
            id,
            { ...patch, notBefore: dateOf(notBefore) },
            { machine: principal.machineId, run, scheduling, clock },
          );
          const [wire] = await presentWireTasks(tx, [row]);
          return wire!;
        }),

      'machine.claim-task': ({ input, principal }) => {
        if (input.machine !== principal.machineId)
          throw new ApiError('forbidden', 'a machine claims only for itself');
        return write(principal.owner, async (tx) => {
          const row = await claimTask(
            tx,
            input.id,
            input.machine,
            { scheduling, clock },
            input.engines,
          );
          const [wire] = await presentWireTasks(tx, [row]);
          return input.engines === undefined ? wire! : { ...wire!, engine: row.engine };
        });
      },

      'client.tasks.list': ({ input, principal, request }) =>
        database.withOwner(principal.owner, async (tx) => {
          const rows = await listTasks(tx, {
            all: isTrue(input.closed),
            projectId: input.project,
            withoutInput: isTrue(input.withoutInput),
          });
          const items = await presentListItems(tx, rows, {
            withProposalSeen: isTrue(input.withProposalSeen),
            withEpic: isTrue(input.withEpic),
            withWaitsFor: isTrue(input.withWaitsFor),
            withServerNote: isTrue(input.withServerNote),
          });
          return {
            tasks: leaveOutInput(
              onlyKnown(
                vocabulary,
                contractOf(request),
                isTrue(input.withEngine) ? withEngines(items, rows) : items,
              ),
              isTrue(input.withoutInput),
            ),
          };
        }),

      'client.tasks.create': ({ input, principal }) => {
        const { when = 'now', place, lane, projectId, epicId, ...fields } = input;
        if (isRepeating(when)) {
          if (!scheduling)
            throw new ApiError('not-enabled', 'scheduling is switched off on this server');
          return write(principal.owner, async (tx, _touched, unchanged) => {
            const added = await addSchedule(tx, draftOfRepeating(input, when));
            if (!added.created) unchanged();
            const [ui] = added.task === null ? [] : await presentUiTasks(tx, [added.task]);
            return { task: ui ?? null };
          });
        }
        return write(principal.owner, async (tx, _touched, unchanged) => {
          const { task, created } = await createTask(tx, {
            ...fields,
            ...(lane === undefined ? {} : { lane }),
            ...(projectId === undefined ? {} : { projectId }),
            ...(epicId === undefined ? {} : { epicId }),
            ...(place === undefined
              ? {}
              : { machine: place.machine, directoryId: place.directoryId }),
            status: typeof when === 'string' ? CREATE_STATUS[when] : 'todo',
            ...(typeof when === 'object' && 'at' in when && when.at !== undefined
              ? { notBefore: new Date(when.at) }
              : {}),
            createdBy: 'user',
          });
          if (!created) unchanged();
          const [ui] = await presentUiTasks(tx, [task]);
          return { task: ui! };
        });
      },

      'client.tasks.move': ({ input, principal }) =>
        write(principal.owner, async (tx) => {
          const row = await moveTask(tx, input, principal.owner, { scheduling, clock });
          const [ui] = await presentUiTasks(tx, [row]);
          return ui!;
        }),

      'client.tasks.mark-proposals-seen': ({ input, principal }) =>
        write(principal.owner, async (tx) => {
          await markProposalsSeen(tx, input.ids);
          return {};
        }),
    };
  };

export const taskHandlers = createTaskHandlers(TASK_VOCABULARY);
