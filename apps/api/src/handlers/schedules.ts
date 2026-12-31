import type { ScopedDatabase } from '../modules/database/index.js';
import { announceChange, announceTaskChange } from '../modules/events/index.js';
import type { HandlerSet } from '../http/handler.js';
import {
  addSchedule,
  editSchedule,
  listSchedules,
  removeSchedule,
  setPaused,
  toWireSchedule,
  updateSchedule,
  type ScheduleView,
} from '../modules/scheduling/index.js';
import { presentWireTasks } from '../modules/tasks/index.js';
import { isTrue } from './tasks.js';

const listed = (withEngine: boolean) => (view: ScheduleView) =>
  withEngine ? { ...toWireSchedule(view), engine: view.engine } : toWireSchedule(view);

export const scheduleHandlers: HandlerSet = (context) => {
  const { database, events } = context.services;
  const write = async <T>(
    owner: string,
    work: (
      tx: ScopedDatabase,
    ) => Promise<{ projectId: string | null; leftProjectId?: string | null; result: T }>,
  ): Promise<T> => {
    const { projectId, leftProjectId = null, result } = await database.withOwner(owner, work);
    if (projectId !== null) await announceTaskChange(events, owner, projectId);
    if (leftProjectId !== null) await announceChange(events, owner, leftProjectId);
    return result;
  };
  const paused = (tx: ScopedDatabase, input: { id: string; paused: boolean }) =>
    setPaused(tx, input.id, input.paused).then((view: ScheduleView) => ({
      projectId: view.projectId,
      result: toWireSchedule(view),
    }));
  return {
    'machine.add-schedule': ({ input, principal }) =>
      write(principal.owner, async (tx) => {
        const added = await addSchedule(tx, input);
        const [wire] = added.task === null ? [] : await presentWireTasks(tx, [added.task]);
        return {
          projectId: added.created ? added.schedule.projectId : null,
          result: { schedule: toWireSchedule(added.schedule), task: wire ?? null },
        };
      }),

    'machine.list-schedules': ({ input, principal }) =>
      database.withOwner(principal.owner, async (tx) => ({
        schedules: (await listSchedules(tx)).map(listed(input.withEngine === true)),
      })),

    'machine.update-schedule': ({ input, principal }) =>
      write(principal.owner, (tx) => paused(tx, input)),

    'machine.edit-schedule': ({ input, principal }) =>
      write(principal.owner, async (tx) => {
        const { id, title, input: prompt, settings } = input;
        const edited =
          settings === undefined
            ? await editSchedule(tx, { id, title, input: prompt })
            : await updateSchedule(tx, { id, title, input: prompt, ...settings });
        return {
          projectId: edited.schedule.projectId,
          result: { schedule: toWireSchedule(edited.schedule), pending: edited.pending },
        };
      }),

    'machine.remove-schedule': ({ input, principal }) =>
      write(principal.owner, async (tx) => ({
        projectId: await removeSchedule(tx, input.id),
        result: {},
      })),

    'client.schedules.list': ({ input, principal }) =>
      database.withOwner(principal.owner, async (tx) => ({
        schedules: (await listSchedules(tx, { projectId: input.project })).map(
          listed(isTrue(input.withEngine)),
        ),
      })),

    'client.schedules.set-paused': ({ input, principal }) =>
      write(principal.owner, (tx) => paused(tx, input)),

    'client.schedules.update': ({ input, principal }) =>
      write(principal.owner, async (tx) => {
        const updated = await updateSchedule(tx, input);
        return {
          projectId: updated.schedule.projectId,
          leftProjectId: updated.leftProjectId,
          result: { schedule: toWireSchedule(updated.schedule), pending: updated.pending },
        };
      }),

    'client.schedules.remove': ({ input, principal }) =>
      write(principal.owner, async (tx) => ({
        projectId: await removeSchedule(tx, input.id),
        result: {},
      })),
  };
};
