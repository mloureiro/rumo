import {
  catalogsClientMachinesRoute,
  deleteClientAccountRoute,
  exportClientAccountRoute,
  getClientKeysRoute,
  getClientLinksRoute,
  getClientRunDefaultsRoute,
  getClientSettingsRoute,
  getClientTitleRulesRoute,
  importClientAccountRoute,
  issueClientMachineRoute,
  listClientDevicesRoute,
  listClientDirectoriesRoute,
  listClientFeedsRoute,
  clientAttentionRoute,
  listClientMachinesRoute,
  listClientPasskeysRoute,
  listClientSchedulesRoute,
  listClientTasksRoute,
  moveClientDirectoryRoute,
  registerClientPasskeyRoute,
  registerOptionsClientPasskeyRoute,
  releaseSnapshotClientAccountRoute,
  removeClientPasskeyRoute,
  removeClientScheduleRoute,
  requestClientFeedRoute,
  revokeClientMachineRoute,
  setClientLinksRoute,
  setClientRunDefaultsRoute,
  setClientSettingsRoute,
  setClientTitleRulesRoute,
  setGrantClientMachineRoute,
  setPausedClientScheduleRoute,
  sharedClientAgentsRoute,
  snapshotClientAccountRoute,
  summaryClientAccountRoute,
  updateClientScheduleRoute,
  type UiDevice,
  type WireSchedule,
} from '@rumo/contract';
import { bindings, createKeySetup, open, seal, type KeySetup } from '@rumo/sealing';

import {
  withRunDefaultsChange,
  type RunDefaultsAnswer,
  type RunDefaultsChange,
} from '../src/run-defaults/run-defaults-model.js';
import { OWNER_KEYS, hours, isoAt } from './board-world.js';
import { failedWith, json, type ChosenFailure } from './fake-board.js';
import { TEST_KDF } from './key-board.js';
import { PROJECT_HOME, TaskWorld } from './task-world.js';

const unanswered = (): Response => json(500, { error: { code: 'internal', message: 'no answer' } });

export interface SeedSchedule {
  readonly id: string;
  readonly title: string;
  readonly icon?: string;
  readonly prompt?: string;
  readonly everyMs?: number;
  readonly projectId?: string;
  readonly paused?: boolean;
  readonly priority?: WireSchedule['priority'];
  readonly machine?: string;
  readonly directoryId?: string;
}

export type DocumentName = 'settings' | 'links' | 'titles';

interface StoredDocument {
  text: string;
  version: number;
}

export const PASSPHRASE = 'correct horse battery staple';
export const TOKEN = `abm_${'a'.repeat(43)}`;
export const REISSUED_TOKEN = `abm_${'b'.repeat(43)}`;

export interface WorldPasskey {
  id: string;
  name: string;
}

const DOCUMENT_ROUTES = {
  settings: {
    get: getClientSettingsRoute,
    set: setClientSettingsRoute,
    binding: bindings.settings,
  },
  links: { get: getClientLinksRoute, set: setClientLinksRoute, binding: bindings.links },
  titles: {
    get: getClientTitleRulesRoute,
    set: setClientTitleRulesRoute,
    binding: bindings.titles,
  },
} as const;

const feedId = (index: number): string => index.toString(16).padStart(16, '0');
export const FEED_ID = feedId(1);

const TABLE_NEEDS: Readonly<Record<string, string>> = {
  epic: 'epics',
  task_dependency: 'dependencies',
};

const ROW_KEY_NEEDS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  task: { epicId: 'epics', proposalSeenAt: 'proposal-seen', startsFollowUps: 'follow-up-start' },
};

const WORLD_SNAPSHOT = '6f1c1f0e-6f0e-4c1b-9d55-0a7d2f6c9a11';

const refusedTable = (): Response =>
  json(400, { error: { code: 'bad-request', message: 'table: Invalid option' } });

export class PagesWorld extends TaskWorld {
  schedules: WireSchedule[] = [];
  readonly writes: { path: string; body: Record<string, unknown> }[] = [];
  readonly documents: Record<DocumentName, StoredDocument | null> = {
    settings: null,
    links: null,
    titles: null,
  };
  sharedAgents: StoredDocument | null = null;
  runDefaults: RunDefaultsAnswer = { account: { model: null, effort: null }, projects: [] };
  readonly runDefaultSets: Record<string, unknown>[] = [];
  readonly documentWrites: { name: DocumentName; text: string; expectedVersion: number }[] = [];
  conflictOnce: DocumentName | null = null;
  grants = new Set<string>();
  usageTexts = new Map<string, string>();
  readonly issued: string[] = [];
  readonly revoked: string[] = [];
  readonly directoryMoves: Record<string, unknown>[] = [];
  readonly directoryUse = new Map<string, 'tasks' | 'running'>();
  readonly failingMachines = new Set<string>();
  feedRequestFailure: ChosenFailure | null = null;
  failing = new Set<
    | 'revoke'
    | 'issue'
    | 'grant'
    | 'feed-request'
    | 'passkeys'
    | 'summary'
    | 'passkey-remove'
    | 'shared-agents'
    | 'machines'
    | 'document-write'
    | 'schedule-shape'
    | 'schedule-pause'
    | 'schedule-remove'
    | 'account-delete'
    | 'schedules-list'
    | 'task-list'
    | 'closed-list'
    | 'feeds-list'
    | 'directories-list'
    | 'directory-move'
    | 'catalogs'
    | 'run-defaults'
    | 'run-defaults-write'
  >();
  feedMachines: { name: string; text: string; requests: string[] }[] = [];
  readonly feedRequests: Record<string, unknown>[] = [];
  passkeys: WorldPasskey[] = [];
  devices: UiDevice[] = [];
  readonly exportRows: Record<string, Record<string, unknown>[]> = {};
  readonly exportPages = new Map<string, string[]>();
  snapshotsTaken = 0;
  readonly snapshotsReleased: string[] = [];
  readonly taskLists: string[] = [];
  attentionPolls = 0;
  readonly imports: { table: string; rows: unknown[]; keyId: string }[] = [];
  readonly skipping = new Set<string>();
  readonly chosenImportFailures = new Map<string, ChosenFailure>();
  readonly heldImports = new Map<string, Promise<void>>();
  heldExport: Promise<void> | null = null;
  readonly importedTasks = new Set<string>();
  deleted: string | null = null;
  keySetup: KeySetup | null = null;
  readonly owner = 'owner';

  async seedKeySetup(): Promise<KeySetup> {
    const created = await createKeySetup(this.owner, PASSPHRASE, TEST_KDF);
    this.keySetup = created.setup;
    return created.setup;
  }

  async seedSchedule(input: SeedSchedule): Promise<WireSchedule> {
    const keys = await OWNER_KEYS;
    const schedule: WireSchedule = {
      id: input.id,
      title: await seal(keys, bindings.title({ schedule: input.id }), input.title),
      ...(input.icon === undefined
        ? {}
        : { icon: await seal(keys, bindings.icon({ schedule: input.id }), input.icon) }),
      input: await seal(
        keys,
        bindings.input({ origin: { schedule: input.id }, creator: 'user' }),
        input.prompt ?? `prompt of ${input.title}`,
      ),
      priority: input.priority ?? 'normal',
      model: null,
      effort: null,
      requestedLane: null,
      autoDone: false,
      machine: input.machine ?? null,
      projectId: input.projectId ?? PROJECT_HOME,
      directoryId: input.directoryId ?? null,
      legacyDirectory: null,
      everyMs: input.everyMs ?? 3_600_000,
      cron: null,
      timezone: null,
      after: null,
      maxConcurrent: null,
      anchorAt: isoAt(-hours(5)),
      nextRunAt: isoAt(hours(1)),
      remaining: null,
      until: null,
      paused: input.paused ?? false,
      ended: false,
      occurrenceTaskId: null,
      createdAt: isoAt(-hours(5)),
    };
    this.schedules.push(schedule);
    return schedule;
  }

  async setDocument(name: DocumentName, text: string, version = 1): Promise<void> {
    this.documents[name] = { text, version };
  }

  private async sealedDocument(name: DocumentName): Promise<unknown> {
    const stored = this.documents[name];
    if (stored === null) return null;
    const keys = await OWNER_KEYS;
    return {
      document: await seal(keys, DOCUMENT_ROUTES[name].binding(stored.version), stored.text),
      version: stored.version,
      updatedAt: isoAt(-hours(1)),
    };
  }

  private async saveDocument(name: DocumentName, body: Record<string, unknown>): Promise<Response> {
    const stored = this.documents[name];
    const current = stored?.version ?? 0;
    const expected = Number(body.expectedVersion);
    if (this.failing.has('document-write')) {
      return json(500, { error: { code: 'internal', message: 'raw server words' } });
    }
    if (this.conflictOnce === name || expected !== current) {
      this.conflictOnce = null;
      return json(409, { error: { code: 'version-conflict', message: 'The document changed.' } });
    }
    const version = Number(body.version);
    const keys = await OWNER_KEYS;
    const text = await open(keys, DOCUMENT_ROUTES[name].binding(version), String(body.document));
    this.documents[name] = { text, version };
    this.documentWrites.push({ name, text, expectedVersion: expected });
    return json(200, {});
  }

  settingsValue(): Record<string, unknown> {
    const stored = this.documents.settings;
    return stored === null ? {} : (JSON.parse(stored.text) as Record<string, unknown>);
  }

  private async machineList(): Promise<Response> {
    const stopped = this.stoppedAnswer();
    const keys = await OWNER_KEYS;
    return json(200, {
      machines: await Promise.all(
        this.machines.map(async (machine) => {
          const usage = this.usageTexts.get(machine.name);
          return {
            name: machine.name,
            createdAt: isoAt(-hours(48)),
            lastSeenAt:
              machine.checksIn === true ? new Date().toISOString() : (machine.lastSeenAt ?? null),
            revokedAt: machine.revokedAt ?? null,
            clientVersion: machine.clientVersion ?? null,
            clientStatus: machine.clientStatus,
            usage:
              usage === undefined
                ? null
                : await seal(keys, bindings.machineDocument('machine.usage', machine.name), usage),
            usageUpdatedAt: null,
            grant: this.grants.has(machine.name),
          };
        }),
      ),
      ...(this.onlineWithinSeconds === undefined
        ? {}
        : { onlineWithinSeconds: this.onlineWithinSeconds }),
      ...stopped,
    });
  }

  private async feedList(): Promise<Response> {
    const keys = await OWNER_KEYS;
    return json(200, {
      machines: await Promise.all(
        this.feedMachines.map(async (machine) => ({
          name: machine.name,
          lastSeenAt: null,
          feeds: await seal(
            keys,
            bindings.machineDocument('machine.feeds', machine.name),
            machine.text,
          ),
          feedsUpdatedAt: isoAt(-hours(1)),
          feedRequests: machine.requests,
        })),
      ),
    });
  }

  protected override async answer(
    method: string,
    path: string,
    body: Record<string, unknown> | null,
  ): Promise<Response> {
    const query = new URL(this.current.pathWithQuery, 'http://localhost').searchParams;
    if (method === 'GET') {
      switch (path) {
        case listClientSchedulesRoute.path: {
          if (this.failing.has('schedules-list')) return unanswered();
          const project = query.get('project');
          return json(200, {
            schedules: this.schedules.filter((s) => project === null || s.projectId === project),
          });
        }
        case listClientTasksRoute.path: {
          this.taskLists.push(this.current.pathWithQuery);
          if (this.failing.has('task-list')) return unanswered();
          const closedIncluded = query.get('closed') === 'true';
          if (closedIncluded && this.failing.has('closed-list')) return unanswered();
          const project = query.get('project');
          const withWaits = query.get('withWaitsFor') === 'true';
          const withServerNote = query.get('withServerNote') === 'true';
          return json(200, {
            tasks: this.tasks
              .filter(
                (task) =>
                  (closedIncluded || !task.closed) &&
                  (project === null || task.projectId === project),
              )
              .map((task) => (withWaits ? { ...task, waitsFor: this.unmetOf(task.id) } : task))
              .map((task) => {
                if (withServerNote || task.lastNote === null) return task;
                const lastNote = { ...task.lastNote };
                delete lastNote.serverText;
                return { ...task, lastNote };
              }),
          });
        }
        case clientAttentionRoute.path:
          this.attentionPolls += 1;
          return json(200, {
            tasks: this.tasks
              .filter((task) => task.status === 'needs-me')
              .map((task) => ({ id: task.id, projectId: task.projectId, since: task.updatedAt })),
          });
        case listClientMachinesRoute.path:
          if (this.failing.has('machines')) {
            return json(500, { error: { code: 'internal', message: 'no answer' } });
          }
          return this.machineList();
        case catalogsClientMachinesRoute.path:
          if (this.failing.has('catalogs')) return unanswered();
          break;
        case listClientFeedsRoute.path:
          return this.failing.has('feeds-list') ? unanswered() : this.feedList();
        case listClientDirectoriesRoute.path:
          if (this.failing.has('directories-list')) return unanswered();
          if (
            this.failingMachines.has(
              new URL(this.current.pathWithQuery, 'http://localhost').searchParams.get('machine') ??
                '',
            )
          ) {
            return unanswered();
          }
          break;
        case getClientSettingsRoute.path:
          return json(200, { document: await this.sealedDocument('settings') });
        case getClientLinksRoute.path:
          return json(200, { document: await this.sealedDocument('links') });
        case getClientTitleRulesRoute.path:
          return json(200, { document: await this.sealedDocument('titles') });
        case sharedClientAgentsRoute.path: {
          if (this.failing.has('shared-agents')) {
            return json(500, { error: { code: 'internal', message: 'no answer' } });
          }
          if (this.sharedAgents === null) return json(200, { document: null });
          const keys = await OWNER_KEYS;
          return json(200, {
            document: {
              document: await seal(
                keys,
                bindings.sharedAgents(this.sharedAgents.version),
                this.sharedAgents.text,
              ),
              version: this.sharedAgents.version,
              pushedAt: isoAt(-hours(1)),
            },
          });
        }
        case getClientRunDefaultsRoute.path:
          return this.failing.has('run-defaults') ? unanswered() : json(200, this.runDefaults);
        case listClientDevicesRoute.path:
          return json(200, { devices: this.devices });
        case listClientPasskeysRoute.path:
          if (this.failing.has('passkeys')) {
            return json(500, { error: { code: 'internal', message: 'no answer' } });
          }
          return json(200, {
            passkeys: this.passkeys.map((passkey) => ({
              ...passkey,
              createdAt: isoAt(-hours(24)),
              lastUsedAt: null,
            })),
          });
        case getClientKeysRoute.path:
          return json(200, { setup: this.keySetup });
        case summaryClientAccountRoute.path:
          if (this.failing.has('summary')) return json(500, { error: { code: 'internal' } });
          return json(200, {
            running: 1,
            tasks: this.tasks.length,
            schedules: this.schedules.length,
            machines: this.machines.length,
            titleRules: 0,
            notes: 3,
            taskPrs: 0,
            sharedAgents: 0,
            linkRules: 0,
            transcriptRuns: 0,
            transcriptEvents: 0,
            projects: 1,
            directories: 0,
          });
        case exportClientAccountRoute.path: {
          const table = query.get('table') ?? '';
          const needed = TABLE_NEEDS[table];
          if (needed !== undefined && !this.features.includes(needed)) return refusedTable();
          if (query.has('snapshot') && !this.features.includes('export-snapshot')) {
            return json(400, { error: { code: 'bad-request', message: 'Unrecognized key' } });
          }
          if (query.has('withFollowUpStart') && !this.features.includes('follow-up-start')) {
            return json(400, { error: { code: 'bad-request', message: 'Unrecognized key' } });
          }
          await this.heldExport;
          const cursor = query.get('cursor');
          this.exportPages.set(table, [...(this.exportPages.get(table) ?? []), cursor ?? '']);
          const rows = this.exportRows[table] ?? [];
          if (cursor === null && rows.length > 1) {
            return json(200, { next: 'page-2', rows: rows.slice(0, 1) });
          }
          return json(200, { next: null, rows: cursor === null ? rows : rows.slice(1) });
        }
        default:
          break;
      }
    }
    if (method === 'POST') {
      switch (path) {
        case setPausedClientScheduleRoute.path: {
          this.writes.push({ path, body: body ?? {} });
          if (this.failing.has('schedule-pause')) {
            return json(409, { error: { code: 'conflict', message: 'The schedule changed.' } });
          }
          const found = this.schedules.find((s) => s.id === body?.id);
          if (found === undefined) {
            return json(404, { error: { code: 'not-found', message: 'no' } });
          }
          found.paused = body?.paused === true;
          return json(200, found);
        }
        case removeClientScheduleRoute.path:
          this.writes.push({ path, body: body ?? {} });
          if (this.failing.has('schedule-remove')) {
            return json(409, { error: { code: 'conflict', message: 'The schedule is running.' } });
          }
          this.schedules = this.schedules.filter((s) => s.id !== body?.id);
          return json(200, {});
        case updateClientScheduleRoute.path: {
          this.writes.push({ path, body: body ?? {} });
          if (this.failing.has('schedule-shape')) return json(200, { code: 'ok' });
          const found = this.schedules.find((s) => s.id === body?.id);
          if (found === undefined) {
            return json(404, { error: { code: 'not-found', message: 'no' } });
          }
          found.title = String(body?.title);
          found.input = String(body?.input);
          found.priority = body?.priority as WireSchedule['priority'];
          found.autoDone = body?.autoDone === true;
          const place = body?.place as { machine: string; directoryId: string } | null | undefined;
          found.machine = place?.machine ?? null;
          found.directoryId = place?.directoryId ?? null;
          const repeat = body?.repeat as { everyMs?: number } | undefined;
          if (repeat?.everyMs !== undefined) found.everyMs = repeat.everyMs;
          return json(200, { schedule: found, pending: 'updated' });
        }
        case issueClientMachineRoute.path: {
          if (this.failing.has('issue'))
            return json(500, { error: { code: 'internal', message: 'no answer' } });
          const name = String(body?.name);
          const known = this.machines.some((machine) => machine.name === name);
          if (!known) this.machines.push({ name, clientStatus: 'unknown' });
          this.issued.push(name);
          return json(200, { token: known ? REISSUED_TOKEN : TOKEN });
        }
        case moveClientDirectoryRoute.path: {
          this.directoryMoves.push(body ?? {});
          if (this.failing.has('directory-move')) {
            return json(500, { error: { code: 'internal', message: 'no answer' } });
          }
          const use = this.directoryUse.get(String(body?.id));
          if (use === 'running')
            return json(409, { error: { code: 'conflict', message: 'running' } });
          if (use === 'tasks' && body?.withUsers !== true) {
            return json(409, { error: { code: 'directory-in-use', message: 'in use' } });
          }
          const moved = this.directories.find((entry) => entry.id === body?.id);
          if (moved !== undefined) moved.projectId = String(body?.projectId);
          return json(200, {});
        }
        case revokeClientMachineRoute.path: {
          if (this.failing.has('revoke'))
            return json(500, { error: { code: 'internal', message: 'no answer' } });
          const machine = this.machines.find((entry) => entry.name === body?.name);
          if (machine === undefined) {
            return json(404, { error: { code: 'not-found', message: 'no machine' } });
          }
          machine.revokedAt = isoAt(0);
          this.revoked.push(machine.name);
          return json(200, {});
        }
        case setGrantClientMachineRoute.path:
          if (this.holdWrites !== null) await this.holdWrites;
          if (this.failing.has('grant'))
            return json(500, { error: { code: 'internal', message: 'no answer' } });
          if (body?.grant === true) this.grants.add(String(body.name));
          else this.grants.delete(String(body?.name));
          return json(200, {});
        case requestClientFeedRoute.path: {
          if (this.feedRequestFailure !== null) return failedWith(this.feedRequestFailure);
          if (this.failing.has('feed-request'))
            return json(500, { error: { code: 'internal', message: 'no answer' } });
          this.feedRequests.push(body ?? {});
          const machine = this.feedMachines.find((entry) => entry.name === body?.machine);
          machine?.requests.push(`${String(body?.action)}:${String(body?.id)}`);
          return json(200, {});
        }
        case setClientRunDefaultsRoute.path:
          if (this.holdWrites !== null) await this.holdWrites;
          if (this.failing.has('run-defaults-write')) return unanswered();
          this.runDefaultSets.push(body ?? {});
          this.runDefaults = withRunDefaultsChange(
            this.runDefaults,
            body as unknown as RunDefaultsChange,
          );
          return json(200, {});
        case setClientSettingsRoute.path:
          return this.saveDocument('settings', body ?? {});
        case setClientLinksRoute.path:
          return this.saveDocument('links', body ?? {});
        case setClientTitleRulesRoute.path:
          return this.saveDocument('titles', body ?? {});
        case registerOptionsClientPasskeyRoute.path:
          return json(200, {
            flow: 'reg-1',
            options: {
              challenge: 'AQID',
              rp: { name: 'Board' },
              user: { id: 'BAUG', name: this.owner, displayName: this.owner },
              pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
            },
          });
        case registerClientPasskeyRoute.path:
          this.passkeys.push({ id: `cred-${this.passkeys.length + 1}`, name: String(body?.name) });
          return json(200, {});
        case removeClientPasskeyRoute.path:
          if (this.failing.has('passkey-remove')) {
            return json(500, { error: { code: 'internal', message: 'no answer' } });
          }
          this.passkeys = this.passkeys.filter((passkey) => passkey.id !== body?.id);
          return json(200, {});
        case snapshotClientAccountRoute.path:
          if (!this.features.includes('export-snapshot')) return unanswered();
          this.snapshotsTaken += 1;
          return json(200, { snapshot: WORLD_SNAPSHOT });
        case releaseSnapshotClientAccountRoute.path:
          if (!this.features.includes('export-snapshot')) return unanswered();
          this.snapshotsReleased.push(String(body?.snapshot));
          return json(200, {});
        case importClientAccountRoute.path: {
          await this.heldImports.get(String(body?.table));
          const chosen = this.chosenImportFailures.get(String(body?.table));
          if (chosen !== undefined) return failedWith(chosen);
          const needed = TABLE_NEEDS[String(body?.table)];
          if (needed !== undefined && !this.features.includes(needed)) return refusedTable();
          const sent = (body?.rows as Record<string, unknown>[]) ?? [];
          const keyNeeds = Object.entries(ROW_KEY_NEEDS[String(body?.table)] ?? {});
          const accepted = sent.filter(
            (row) =>
              !this.skipping.has(String(body?.table)) &&
              keyNeeds.every(([key, feature]) => !(key in row) || this.features.includes(feature)),
          );
          const sameRequest = new Set(accepted.map((row) => row.id));
          const isOrphan = (row: Record<string, unknown>): boolean =>
            body?.table === 'task' &&
            typeof row.parentId === 'string' &&
            !this.importedTasks.has(row.parentId) &&
            !sameRequest.has(row.parentId);
          const rows = accepted.filter((row) => !isOrphan(row));
          if (body?.table === 'task') rows.forEach((row) => this.importedTasks.add(String(row.id)));
          this.imports.push({ table: String(body?.table), rows, keyId: String(body?.keyId) });
          return json(200, {
            inserted: rows.length,
            existing: 0,
            invalid: sent.length - accepted.length,
            orphaned: accepted.length - rows.length,
          });
        }
        case deleteClientAccountRoute.path:
          if (this.failing.has('account-delete')) {
            return json(500, {
              error: { code: 'internal', message: 'The account could not be reached.' },
            });
          }
          if (body?.username !== this.owner) {
            return json(403, { error: { code: 'forbidden', message: 'Wrong username.' } });
          }
          this.deleted = this.owner;
          this.session = 'none';
          return json(200, {});
        default:
          break;
      }
    }
    return super.answer(method, path, body);
  }
}
