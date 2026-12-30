import {
  archiveClientProjectRoute,
  closeClientEpicRoute,
  createClientEpicRoute,
  createClientProjectRoute,
  createClientTaskRoute,
  deleteClientEpicRoute,
  deleteClientProjectRoute,
  listClientEpicsRoute,
  listClientProjectsRoute,
  reopenClientEpicRoute,
  updateClientEpicRoute,
  unarchiveClientProjectRoute,
  updateClientProjectRoute,
} from '@rumo/contract';
import { bindings, open, seal, type Binding, type Keys } from '@rumo/sealing';

import { OWNER_KEYS, hours, isoAt } from './board-world.js';
import { fated, json } from './fake-board.js';
import { PagesWorld } from './pages-world.js';

export const PROJECT_HOME_ID = '11111111-1111-4111-8111-111111111111';
export const PROJECT_ALPHA = '77777777-7777-4777-8777-777777777771';
export const PROJECT_BRAVO = '77777777-7777-4777-8777-777777777772';

export interface ProjectRow {
  id: string;
  name: string | null;
  icon: string | null;
  isDefault: boolean;
  archived: boolean;
}

export interface EpicRow {
  id: string;
  projectId: string;
  name: string;
  icon: string | null;
  closed: boolean;
  rootTaskId?: string;
}

export class ProjectsWorld extends PagesWorld {
  rows: ProjectRow[] = [];
  epicRows: EpicRow[] = [];
  failEpicWrites = false;
  epicListDelayMs = 0;
  failEpicList = false;
  epicLists = 0;
  projectLists = 0;

  async seedProjects(rows: readonly Omit<ProjectRow, 'archived'>[]): Promise<void> {
    this.rows = rows.map((row) => ({ ...row, archived: false }));
  }

  private async epicList(withRoot: boolean): Promise<Response> {
    this.epicLists += 1;
    if (withRoot && !this.features.includes('epic-root'))
      return json(400, { error: { code: 'bad-request', message: 'Unrecognized key' } });
    const keys = await OWNER_KEYS;
    if (this.epicListDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, this.epicListDelayMs));
    }
    if (this.failEpicList) {
      return json(500, { error: { code: 'internal', message: 'The server failed.' } });
    }
    return json(200, {
      epics: await Promise.all(
        this.epicRows.map(async (row, position) => ({
          id: row.id,
          projectId: row.projectId,
          name: await seal(keys, bindings.epicName(row.id), row.name),
          icon: row.icon === null ? null : await seal(keys, bindings.epicIcon(row.id), row.icon),
          closedAt: row.closed ? isoAt(-hours(1)) : null,
          createdAt: isoAt(-hours(100 - position)),
          updatedAt: isoAt(-hours(100 - position)),
          ...(withRoot ? { rootTaskId: row.rootTaskId ?? null } : {}),
        })),
      ),
    });
  }

  private async epicWrite(path: string, request: Record<string, unknown>): Promise<Response> {
    this.writes.push({ path, body: request });
    if (this.failEpicWrites) {
      return json(500, { error: { code: 'internal', message: 'The server failed.' } });
    }
    const keys = await OWNER_KEYS;
    if (path === createClientEpicRoute.path) {
      const id = String(request.id);
      const task = this.tasks.find((candidate) => candidate.id === request.taskId);
      const projectId = typeof request.projectId === 'string' ? request.projectId : task?.projectId;
      if (projectId === undefined) {
        return json(404, { error: { code: 'not-found', message: 'No such task.' } });
      }
      if (this.epicRows.some((candidate) => candidate.id === id)) return json(200, {});
      this.epicRows.push({
        id,
        projectId,
        name: (await opened(keys, bindings.epicName(id), request.name)) ?? '',
        icon: await opened(keys, bindings.epicIcon(id), request.icon),
        closed: false,
      });
      if (task !== undefined) task.epicId = id;
      return json(200, {});
    }
    const row = this.epicRows.find((candidate) => candidate.id === request.id);
    if (row === undefined) {
      return json(404, { error: { code: 'not-found', message: 'No such epic.' } });
    }
    if (path === updateClientEpicRoute.path) {
      if (typeof request.name === 'string') {
        row.name = (await opened(keys, bindings.epicName(row.id), request.name)) ?? row.name;
      }
      if ('icon' in request) row.icon = await opened(keys, bindings.epicIcon(row.id), request.icon);
    }
    if (path === closeClientEpicRoute.path) row.closed = true;
    if (path === reopenClientEpicRoute.path) row.closed = false;
    if (path === deleteClientEpicRoute.path) {
      this.epicRows = this.epicRows.filter((candidate) => candidate.id !== row.id);
      for (const task of this.tasks) if (task.epicId === row.id) task.epicId = null;
    }
    return json(200, {});
  }

  protected override async answer(
    method: string,
    path: string,
    body: Record<string, unknown> | null,
  ): Promise<Response> {
    if (method === 'GET' && path === listClientProjectsRoute.path) {
      this.projectLists += 1;
      const keys = await OWNER_KEYS;
      return json(200, {
        projects: await Promise.all(
          this.rows.map(async (row, position) => ({
            id: row.id,
            name:
              row.name === null ? null : await seal(keys, bindings.projectName(row.id), row.name),
            icon:
              row.icon === null ? null : await seal(keys, bindings.projectIcon(row.id), row.icon),
            position,
            isDefault: row.isDefault,
            archivedAt: row.archived ? isoAt(-hours(1)) : null,
            createdAt: isoAt(-hours(100)),
            updatedAt: isoAt(-hours(100)),
          })),
        ),
      });
    }
    if (method === 'GET' && path === listClientEpicsRoute.path) {
      const query = new URL(this.current.pathWithQuery, 'http://localhost').searchParams;
      return this.epicList(query.get('withRoot') === 'true');
    }
    if (method === 'POST' && path === createClientTaskRoute.path) {
      this.writes.push({ path, body: body ?? {} });
      return json(200, { task: null });
    }
    const epicWrites: readonly string[] = [
      createClientEpicRoute.path,
      updateClientEpicRoute.path,
      closeClientEpicRoute.path,
      reopenClientEpicRoute.path,
      deleteClientEpicRoute.path,
    ];
    if (method === 'POST' && epicWrites.includes(path)) {
      return fated(this.answerFates, path, await this.epicWrite(path, body ?? {}));
    }
    const projectWrites: readonly string[] = [
      createClientProjectRoute.path,
      updateClientProjectRoute.path,
      archiveClientProjectRoute.path,
      unarchiveClientProjectRoute.path,
      deleteClientProjectRoute.path,
    ];
    if (!projectWrites.includes(path)) return super.answer(method, path, body);
    const request = body ?? {};
    const keys = await OWNER_KEYS;
    const row = this.rows.find((candidate) => candidate.id === request.id);
    switch (path) {
      case createClientProjectRoute.path:
        this.writes.push({ path, body: request });
        if (row === undefined) {
          this.rows.push({
            id: String(request.id),
            name: await opened(keys, bindings.projectName(String(request.id)), request.name),
            icon: await opened(keys, bindings.projectIcon(String(request.id)), request.icon),
            isDefault: false,
            archived: false,
          });
        }
        return fated(this.answerFates, path, json(200, {}));
      case updateClientProjectRoute.path:
        this.writes.push({ path, body: request });
        if (row === undefined) return notFound();
        if (typeof request.name === 'string') {
          row.name = await opened(keys, bindings.projectName(row.id), request.name);
        }
        if ('icon' in request) {
          row.icon = await opened(keys, bindings.projectIcon(row.id), request.icon);
        }
        return json(200, {});
      case archiveClientProjectRoute.path:
      case unarchiveClientProjectRoute.path:
        this.writes.push({ path, body: request });
        if (row === undefined) return notFound();
        row.archived = path === archiveClientProjectRoute.path;
        return json(200, {});
      case deleteClientProjectRoute.path: {
        this.writes.push({ path, body: request });
        if (row === undefined) return notFound();
        const used = this.tasks.some((task) => task.projectId === row.id);
        if (used && request.then === undefined) {
          return json(409, { error: { code: 'conflict', message: 'The project has tasks.' } });
        }
        if (request.then === 'delete') {
          this.tasks = this.tasks.filter((task) => task.projectId !== row.id);
        }
        if (request.then === 'move-to-default') {
          for (const task of this.tasks) {
            if (task.projectId === row.id) task.projectId = PROJECT_HOME_ID;
          }
        }
        this.rows = this.rows.filter((candidate) => candidate.id !== row.id);
        return json(200, {});
      }
      default:
        return super.answer(method, path, body);
    }
  }
}

const opened = async (keys: Keys, binding: Binding, envelope: unknown): Promise<string | null> =>
  typeof envelope === 'string' ? open(keys, binding, envelope) : null;

const notFound = (): Response =>
  json(404, { error: { code: 'not-found', message: 'No such project.' } });
