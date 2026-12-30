import {
  BOARD_EXPORT_FORMAT,
  BOARD_EXPORT_VERSION,
  exportClientAccountRoute,
  listClientPasskeysRoute,
  parseBoardExportLine,
  setClientSettingsRoute,
  snapshotClientAccountRoute,
} from '@rumo/contract';
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BUILD_COMMIT } from '../src/build-info.js';
import { PART_VERSION } from '../src/version.js';
import { shortCommit } from '../src/version-label.js';
import {
  EPIC_ID,
  accountRecord,
  noteRecord,
  scheduleRecord,
  taskRecord,
  type AccountRowTable,
} from './account-rows.js';
import { IMPORT_NOT_IN_APP } from '../src/keys/account-import.js';
import { PASSKEY_NOT_IN_APP } from '../src/routes/settings/PasskeysSection.js';
import { OWNER_KEYS, frozenClock } from './board-world.js';
import { json, nativeBridge } from './fake-board.js';
import { openSettings, rowOf, toastOf } from './page-helpers.js';
import { PagesWorld } from './pages-world.js';
import { renderApp, serverVersion } from './render.js';

const fault = vi.hoisted(() => ({ parse: null as Error | null }));

vi.mock('../src/keys/account-import.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('../src/keys/account-import.js')>();
  return {
    ...original,
    parseAccountExport: (...args: Parameters<typeof original.parseAccountExport>) => {
      if (fault.parse !== null) throw fault.parse;
      return original.parseAccountExport(...args);
    },
  };
});

let world: PagesWorld;

const render = (check = world.check) => {
  vi.stubGlobal('fetch', world.fetch);
  return renderApp({ path: '/settings', check, clock: frozenClock });
};

const renderInWrapper = () => {
  vi.stubGlobal('fetch', world.fetch);
  return renderApp({
    path: '/settings',
    check: world.check,
    clock: frozenClock,
    context: { pageOrigin: 'http://localhost', bridge: nativeBridge(world) },
  });
};

beforeEach(() => {
  fault.parse = null;
  world = new PagesWorld({ session: 'not-required' });
  world.features = ['board-export'];
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const stubPasskeys = () => {
  const create = vi.fn(async () => ({
    id: 'new-credential',
    rawId: new Uint8Array([1, 2, 3]).buffer,
    type: 'public-key',
    response: {
      clientDataJSON: new Uint8Array([4]).buffer,
      attestationObject: new Uint8Array([5]).buffer,
    },
    getClientExtensionResults: () => ({}),
  }));
  vi.stubGlobal('PublicKeyCredential', class {});
  Object.defineProperty(navigator, 'credentials', { value: { create }, configurable: true });
  return create;
};

describe('Settings › Devices passkeys', () => {
  it('[web-075] lists the passkeys and adds one under the name given', async () => {
    world.passkeys = [{ id: 'cred-1', name: 'Laptop key' }];
    const create = stubPasskeys();
    const { user } = render();
    await openSettings(user, 'Devices');
    expect(await rowOf('Laptop key')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Add passkey' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByRole('button', { name: 'Add passkey' })).toBeDisabled();
    await user.type(dialog.getByLabelText('Name'), 'Phone key');
    await user.click(dialog.getByRole('button', { name: 'Add passkey' }));

    expect(await rowOf('Phone key')).toBeInTheDocument();
    expect(create).toHaveBeenCalledTimes(1);
    expect(world.passkeys.map((passkey) => passkey.name)).toEqual(['Laptop key', 'Phone key']);
  });

  it('[web-546] says the passkeys are loading until the list answers', async () => {
    world.passkeys = [{ id: 'cred-1', name: 'Laptop key' }];
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const answer = world.fetch.getMockImplementation();
    world.fetch.mockImplementation(async (input, init) => {
      if (new URL(String(input), 'http://localhost').pathname === listClientPasskeysRoute.path) {
        await held;
      }
      return answer?.(input, init) ?? new Response(null, { status: 500 });
    });
    const { user } = render();
    await openSettings(user, 'Devices');

    const section = within(await screen.findByRole('region', { name: 'Passkeys' }));
    expect(section.getByText('Loading…')).toBeInTheDocument();
    expect(screen.queryByText('No passkeys are registered.')).not.toBeInTheDocument();

    release();
    expect(await section.findByRole('list', { name: 'Registered passkeys' })).toBeInTheDocument();
    expect(section.queryByText('Loading…')).not.toBeInTheDocument();
  });

  it('[web-075] removes a passkey only after the confirmation', async () => {
    world.passkeys = [{ id: 'cred-1', name: 'Laptop key' }];
    stubPasskeys();
    const { user } = render();
    await openSettings(user, 'Devices');
    await user.click(
      within(await rowOf('Laptop key')).getByRole('button', { name: 'Remove passkey Laptop key' }),
    );
    const dialog = within(await screen.findByRole('dialog'));
    expect(world.passkeys).toHaveLength(1);
    expect(dialog.getByText('Laptop key will no longer sign you in.')).toBeInTheDocument();
    await user.click(dialog.getByRole('button', { name: 'Remove passkey' }));

    await waitFor(() => expect(screen.queryByText('Laptop key')).not.toBeInTheDocument());
    expect(world.passkeys).toEqual([]);
  });

  it('[web-390] inside a wrapper Passkeys says where to add one, offers no Add passkey and still lists with Remove', async () => {
    world.passkeys = [{ id: 'cred-1', name: 'Laptop key' }];
    stubPasskeys();
    const { user } = renderInWrapper();
    await openSettings(user, 'Devices');
    expect(await screen.findByText(PASSKEY_NOT_IN_APP)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add passkey' })).not.toBeInTheDocument();
    expect(screen.getByText(PASSKEY_NOT_IN_APP).closest('[role]')).toBeNull();
    expect(
      within(await rowOf('Laptop key')).getByRole('button', { name: 'Remove passkey Laptop key' }),
    ).toBeInTheDocument();
  });

  it('[web-390] inside a wrapper without WebAuthn Passkeys shows the wrapper sentence alone', async () => {
    vi.stubGlobal('PublicKeyCredential', undefined);
    const { user } = renderInWrapper();
    await openSettings(user, 'Devices');
    expect(await screen.findByText(PASSKEY_NOT_IN_APP)).toBeInTheDocument();
    expect(screen.queryByText('This browser cannot register a passkey.')).not.toBeInTheDocument();
  });

  it('[web-119] a passkey list that fails to load says so and loads again on retry', async () => {
    world.passkeys = [{ id: 'cred-1', name: 'Laptop key' }];
    world.failing.add('passkeys');
    stubPasskeys();
    const { user } = render();
    await openSettings(user, 'Devices');
    expect(await screen.findByRole('alert')).toHaveTextContent('The passkeys could not be loaded.');
    expect(screen.queryByText('No passkeys are registered.')).not.toBeInTheDocument();

    world.failing.delete('passkeys');
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await rowOf('Laptop key')).toBeInTheDocument();
  });

  it('[web-119] a passkey that cannot be removed is said so in the confirmation and stays listed', async () => {
    world.passkeys = [{ id: 'cred-1', name: 'Laptop key' }];
    world.failing.add('passkey-remove');
    stubPasskeys();
    const { user } = render();
    await openSettings(user, 'Devices');
    await user.click(
      within(await rowOf('Laptop key')).getByRole('button', { name: 'Remove passkey Laptop key' }),
    );
    const dialog = within(await screen.findByRole('dialog'));
    await user.click(dialog.getByRole('button', { name: 'Remove passkey' }));

    const sentence = 'Laptop key could not be removed. The server could not finish the request.';
    expect(await dialog.findByRole('alert')).toHaveTextContent(sentence);
    expect(dialog.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(toastOf()).toHaveTextContent(sentence);
    expect(world.passkeys).toHaveLength(1);
  });

  it('[web-075] a passkey prompt the owner closes says it was cancelled and raises no toast', async () => {
    const create = stubPasskeys();
    create.mockResolvedValueOnce(null as never);
    const { user } = render();
    await openSettings(user, 'Devices');
    await user.click(await screen.findByRole('button', { name: 'Add passkey' }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.type(dialog.getByLabelText('Name'), 'Phone key');
    await user.click(dialog.getByRole('button', { name: 'Add passkey' }));

    expect(await dialog.findByRole('alert')).toHaveTextContent(
      'The passkey request was cancelled.',
    );
    expect(screen.getAllByRole('alert')).toHaveLength(1);
  });

  it.each(['NotAllowedError', 'AbortError'])(
    '[web-344] a %s from the passkey prompt reads as cancelled beside the button and raises no toast',
    async (name) => {
      const create = stubPasskeys();
      create.mockRejectedValueOnce(new DOMException('the browser words', name));
      const { user } = render();
      await openSettings(user, 'Devices');
      await user.click(await screen.findByRole('button', { name: 'Add passkey' }));
      const dialog = within(await screen.findByRole('dialog'));
      await user.type(dialog.getByLabelText('Name'), 'Phone key');
      await user.click(dialog.getByRole('button', { name: 'Add passkey' }));

      expect(await dialog.findByRole('alert')).toHaveTextContent(
        'The passkey request was cancelled.',
      );
      expect(screen.getAllByRole('alert')).toHaveLength(1);
    },
  );

  it('[web-344] a SecurityError from the passkey prompt says the browser could not complete it beside the button and in a toast', async () => {
    const create = stubPasskeys();
    create.mockRejectedValueOnce(new DOMException('the browser words', 'SecurityError'));
    const { user } = render();
    await openSettings(user, 'Devices');
    await user.click(await screen.findByRole('button', { name: 'Add passkey' }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.type(dialog.getByLabelText('Name'), 'Phone key');
    await user.click(dialog.getByRole('button', { name: 'Add passkey' }));

    const sentence =
      'The passkey could not be added. The browser could not complete the passkey request.';
    expect(await dialog.findByRole('alert')).toHaveTextContent(sentence);
    expect(toastOf()).toHaveTextContent(sentence);
    expect(screen.getAllByRole('alert')).toHaveLength(2);
  });

  it('[web-075] says so when the browser cannot register a passkey', async () => {
    vi.stubGlobal('PublicKeyCredential', undefined);
    const { user } = render();
    await openSettings(user, 'Devices');
    expect(await screen.findByText('This browser cannot register a passkey.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add passkey' })).toBeDisabled();
  });
});

describe('Settings › Account export and import', () => {
  const capture = () => {
    const blobs: Blob[] = [];
    const names: string[] = [];
    URL.createObjectURL = vi.fn((blob: Blob | MediaSource) => {
      blobs.push(blob as Blob);
      return 'blob:export';
    });
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      names.push(this.download);
    });
    return { blobs, names };
  };

  it('[web-075] exports the key setup and every table as one file', async () => {
    const setup = await world.seedKeySetup();
    world.exportRows.task = [{ id: 'one' }, { id: 'two' }];
    world.exportRows.setting = [
      { document: 'abe1.x', version: 1, updatedAt: '2026-11-25T10:00:00Z' },
    ];
    const saved = capture();
    const { user } = render();
    await openSettings(user, 'Account');
    await user.click(await screen.findByRole('button', { name: 'Export' }));

    expect(await screen.findByRole('status')).toHaveTextContent('The export was saved.');
    expect(saved.names).toEqual(['rumo-export.ndjson']);
    const lines = (await saved.blobs[0]!.text()).split('\n').filter((line) => line !== '');
    const header = parseBoardExportLine(lines[0] ?? '', 0);
    expect(header).toMatchObject({ format: BOARD_EXPORT_FORMAT, version: BOARD_EXPORT_VERSION });
    const records = lines.slice(1).map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(records[0]).toMatchObject({
      owner: 'owner',
      table: 'user',
      row: { keyId: setup.keyId, keySlots: setup.slots },
    });
    expect(records.filter((record) => record.table === 'task').map((record) => record.row)).toEqual(
      [{ id: 'one' }, { id: 'two' }],
    );
    expect(records.find((record) => record.table === 'document')?.row).toMatchObject({
      kind: 'settings',
      version: 1,
    });
    expect(world.exportPages.get('task')).toEqual(['', 'page-2']);
    expect([...world.exportPages.keys()]).not.toContain('epic');
    expect([...world.exportPages.keys()]).not.toContain('task_dependency');
  });

  it('[web-640] keeps the date of the last export sealed in the settings document and shows it, and says so when it cannot', async () => {
    world.features = ['board-export', 'settings-document'];
    await world.seedKeySetup();
    capture();
    const { user } = render();
    await openSettings(user, 'Account');
    const exportButton = await screen.findByRole('button', { name: 'Export' });
    expect(screen.queryByText(/^Last export/)).not.toBeInTheDocument();

    await user.click(exportButton);

    expect(await screen.findByText(/^Last export/)).toHaveAttribute('datetime');
    expect(screen.getByRole('status')).not.toHaveTextContent('could not be kept');
    const saves = world.fetch.mock.calls.filter(([input]) =>
      String(input).includes(setClientSettingsRoute.path),
    );
    expect(saves).toHaveLength(1);
    expect(String(saves[0]?.[1]?.body)).not.toContain('lastExportAt');

    const answer = world.fetch.getMockImplementation()!;
    world.fetch.mockImplementation(async (input, init) =>
      String(input).includes(setClientSettingsRoute.path)
        ? json(500, { error: { code: 'internal', message: 'no' } })
        : answer(input, init),
    );
    await user.click(exportButton);
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(
        'The export was saved. It holds your data sealed with your key. The date of this export could not be kept.',
      ),
    );
  });

  it('[web-330] saves the export through one snapshot on a server that offers snapshots', async () => {
    world.features = ['board-export', 'export-snapshot'];
    await world.seedKeySetup();
    world.exportRows.task = [{ id: 'one' }, { id: 'two' }];
    const saved = capture();
    const { user } = render();
    await openSettings(user, 'Account');
    await user.click(await screen.findByRole('button', { name: 'Export' }));

    expect(await screen.findByRole('status')).toHaveTextContent('The export was saved.');
    expect(saved.names).toEqual(['rumo-export.ndjson']);
    expect(world.snapshotsTaken).toBe(1);
    expect(world.snapshotsReleased).toHaveLength(1);
  });

  it("[web-360] a failed export says what failed and why in the app's words, with its own words for a snapshot that is gone and for an unreadable answer, and raises no toast", async () => {
    world.features = ['board-export', 'export-snapshot'];
    await world.seedKeySetup();
    const saved = capture();
    const answer = world.fetch.getMockImplementation();
    if (answer === undefined) throw new Error('the world has no fetch');
    const answering = (route: string, response: () => Response) =>
      world.fetch.mockImplementation(async (input, init) =>
        new URL(String(input), 'http://localhost').pathname === route
          ? response()
          : answer(input, init),
      );
    const { user } = render();
    await openSettings(user, 'Account');
    const exportButton = await screen.findByRole('button', { name: 'Export' });

    const failsWith = async (sentence: string) => {
      await user.click(exportButton);
      const notice = await screen.findByRole('alert');
      expect(notice).toHaveTextContent(new RegExp(`^${sentence}$`));
      expect(notice).toHaveAttribute('data-tone', 'danger');
      expect(notice.closest('.rumo-toasts')).toBeNull();
      expect(screen.getAllByRole('alert')).toHaveLength(1);
      expect(screen.queryByText(/raw server words|no such snapshot|<html>/)).toBeNull();
      await waitFor(() => expect(exportButton).toBeEnabled());
    };

    answering(snapshotClientAccountRoute.path, () =>
      json(500, { error: { code: 'internal', message: 'raw server words' } }),
    );
    await failsWith('The export could not be saved. The server could not finish the request.');

    world.fetch.mockImplementation(answer);
    answering(exportClientAccountRoute.path, () =>
      json(404, { error: { code: 'not-found', message: 'no such snapshot' } }),
    );
    await failsWith(
      'The export could not be saved. A newer export replaced this one, or it ran too long: export again.',
    );

    world.fetch.mockImplementation(answer);
    answering(exportClientAccountRoute.path, () => new Response('<html>', { status: 200 }));
    await failsWith("The server's answer could not be read. Nothing was saved: export again.");

    world.fetch.mockImplementation(answer);
    await user.click(exportButton);
    expect(await screen.findByRole('status')).toHaveTextContent('The export was saved.');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(saved.names).toEqual(['rumo-export.ndjson']);
  });

  it('[web-075] exports the epics and task dependencies of a server that offers them', async () => {
    world.features = ['board-export', 'epics', 'dependencies'];
    await world.seedKeySetup();
    world.exportRows.epic = [{ id: 'epic-1' }];
    world.exportRows.task_dependency = [{ taskId: 'two', blockerId: 'one' }];
    const saved = capture();
    const { user } = render();
    await openSettings(user, 'Account');
    await user.click(await screen.findByRole('button', { name: 'Export' }));

    expect(await screen.findByRole('status')).toHaveTextContent('The export was saved.');
    const records = (await saved.blobs[0]!.text())
      .split('\n')
      .filter((line) => line !== '')
      .slice(1)
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    const rowsOf = (table: string) =>
      records.filter((record) => record.table === table).map((record) => record.row);
    expect(rowsOf('epic')).toEqual([{ id: 'epic-1' }]);
    expect(rowsOf('task_dependency')).toEqual([{ taskId: 'two', blockerId: 'one' }]);
  });

  const exportFile = async (
    keyId: string,
    extra: readonly (AccountRowTable | object)[] = [],
  ): Promise<File> => {
    const setup = await world.seedKeySetup();
    const lines = [
      {
        format: BOARD_EXPORT_FORMAT,
        version: BOARD_EXPORT_VERSION,
        createdAt: '2026-11-25T10:00:00.000Z',
        source: { kind: 'api', version: '1.0.0' },
      },
      {
        owner: 'owner',
        table: 'user',
        row: {
          createdAt: '2026-11-25T10:00:00.000Z',
          keyId,
          keySlots: setup.slots,
          source: null,
        },
      },
      {
        owner: 'owner',
        table: 'project',
        row: {
          id: '11111111-1111-4111-8111-111111111111',
          name: null,
          icon: null,
          position: 0,
          isDefault: true,
          archivedAt: null,
          createdAt: '2026-11-25T10:00:00.000Z',
          updatedAt: '2026-11-25T10:00:00.000Z',
        },
      },
      ...extra.map((entry) => (typeof entry === 'string' ? accountRecord(entry) : entry)),
    ];
    return new File([lines.map((line) => JSON.stringify(line)).join('\n')], 'export.ndjson');
  };

  it('[web-075] imports the rows of an export made with the same key', async () => {
    const keys = await OWNER_KEYS;
    const file = await exportFile(keys.keyId);
    const { user } = render();
    await openSettings(user, 'Account');
    await screen.findByRole('button', { name: 'Import' });
    await user.upload(screen.getByLabelText('Import file'), file);

    const notice = await screen.findByRole('status');
    expect(notice).toHaveTextContent('Imported 1 rows.');
    expect(notice).toHaveAttribute('data-tone', 'ok');
    expect(world.imports).toHaveLength(1);
    expect(world.imports[0]).toMatchObject({ table: 'project', keyId: keys.keyId });
  });

  it('[web-581] shows after an import what happened to each kind of row in the file', async () => {
    world.skipping.add('project');
    const keys = await OWNER_KEYS;
    const file = await exportFile(keys.keyId);
    const { user } = render();
    await openSettings(user, 'Account');
    await screen.findByRole('button', { name: 'Import' });
    expect(screen.queryByRole('table', { name: 'Import result' })).not.toBeInTheDocument();
    await user.upload(screen.getByLabelText('Import file'), file);

    const table = await screen.findByRole('table', { name: 'Import result' });
    const rows = within(table)
      .getAllByRole('row')
      .map((row) => [...row.children].map((cell) => cell.textContent));
    expect(rows).toEqual([
      ['Table', 'Inserted', 'Already here', 'Invalid', 'Orphaned'],
      ['projects', '0', '0', '1', '0'],
    ]);
  });

  it('[web-580] shows what the account holds, a zero as a zero', async () => {
    const { user } = render();
    await openSettings(user, 'Account');

    const summary = await screen.findByRole('list', { name: 'Summary' });
    expect(
      within(summary)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual([
      '0 tasks',
      '1 running',
      '0 schedules',
      '0 machines',
      '0 rules',
      '3 notes',
      '0 pull requests',
      '0 agents',
      '0 transcripts',
      '1 project',
      '0 directories',
    ]);
  });

  it('[web-580] says that the counts could not be loaded and loads them again on retry', async () => {
    world.failing.add('summary');
    const { user } = render();
    await openSettings(user, 'Account');
    const failed = (await screen.findByText('The account summary could not be loaded.')).closest(
      '[role="alert"]',
    ) as HTMLElement;
    expect(screen.queryByRole('list', { name: 'Summary' })).not.toBeInTheDocument();

    world.failing.delete('summary');
    await user.click(within(failed).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('list', { name: 'Summary' })).toBeInTheDocument();
  });

  it('[web-075] shows the totals of an import that skipped rows as a warning', async () => {
    world.skipping.add('project');
    const keys = await OWNER_KEYS;
    const file = await exportFile(keys.keyId);
    const { user } = render();
    await openSettings(user, 'Account');
    await screen.findByRole('button', { name: 'Import' });
    await user.upload(screen.getByLabelText('Import file'), file);

    const notice = await screen.findByRole('status');
    expect(notice).toHaveTextContent('Imported 0 rows. 0 were already here and 1 were skipped.');
    expect(notice).toHaveAttribute('data-tone', 'warn');
  });

  it('[web-075] says an import stopped when its second request fails', async () => {
    world.chosenImportFailures.set('task', { status: 500, code: 'internal' });
    const keys = await OWNER_KEYS;
    const file = await exportFile(keys.keyId, [taskRecord('task-a', { epicId: null })]);
    const { user } = render();
    await openSettings(user, 'Account');
    await screen.findByRole('button', { name: 'Import' });
    await user.upload(screen.getByLabelText('Import file'), file);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The import stopped before it finished. The server could not finish the request. The rows already imported are kept. Import the same file again to add the rest.',
    );
    expect(world.imports.map((entry) => entry.table)).toEqual(['project']);
  });

  it("[web-361] an import failure outside the import's own cases reads as the stopped sentence in Settings", async () => {
    fault.parse = new Error('raw words of a bug');
    const keys = await OWNER_KEYS;
    const file = await exportFile(keys.keyId);
    const { user } = render();
    await openSettings(user, 'Account');
    await screen.findByRole('button', { name: 'Import' });
    await user.upload(screen.getByLabelText('Import file'), file);

    const notice = await screen.findByRole('alert');
    expect(notice).toHaveTextContent(
      /^The import stopped before it finished\. An unexpected error stopped it\. The rows already imported are kept\. Import the same file again to add the rest\.$/,
    );
    expect(notice.closest('.rumo-toasts')).toBeNull();
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.queryByText(/raw words of a bug/)).toBeNull();
    expect(world.imports).toEqual([]);
  });

  it('[web-075] shows which table is being imported and a bar while a request is held, and neither after it ends', async () => {
    let release: () => void = () => undefined;
    world.heldImports.set(
      'task',
      new Promise<void>((resolve) => {
        release = resolve;
      }),
    );
    const keys = await OWNER_KEYS;
    const file = await exportFile(keys.keyId, [taskRecord('task-a', { epicId: null })]);
    const { user } = render();
    await openSettings(user, 'Account');
    await screen.findByRole('button', { name: 'Import' });
    await user.upload(screen.getByLabelText('Import file'), file);

    expect(
      await screen.findByText('Importing tasks: 1 of 2 rows', {}, { timeout: 3000 }),
    ).toHaveAttribute('role', 'status');
    expect(screen.getByRole('progressbar', { name: 'Import progress' })).toBeInTheDocument();
    release();
    expect(await screen.findByText(/^Imported 2 rows\./)).toBeInTheDocument();
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.queryByText(/^Importing /)).toBeNull();
  });

  it('[web-075] focus is on Import after an import fails', async () => {
    world.chosenImportFailures.set('task', { status: 500, code: 'internal' });
    const keys = await OWNER_KEYS;
    const file = await exportFile(keys.keyId, [taskRecord('task-a', { epicId: null })]);
    const { user } = render();
    await openSettings(user, 'Account');
    const button = await screen.findByRole('button', { name: 'Import' });
    await user.upload(screen.getByLabelText('Import file'), file);

    await screen.findByRole('alert');
    await waitFor(() => expect(button).toHaveFocus());
  });

  it('[web-075] focus is on Import after an import succeeds', async () => {
    const keys = await OWNER_KEYS;
    const file = await exportFile(keys.keyId);
    const { user } = render();
    await openSettings(user, 'Account');
    const button = await screen.findByRole('button', { name: 'Import' });
    await user.upload(screen.getByLabelText('Import file'), file);

    await screen.findByRole('status');
    await waitFor(() => expect(button).toHaveFocus());
  });

  it('[web-075] imports the tables of a file in the order the server accepts', async () => {
    world.features = ['board-export', 'epics', 'dependencies'];
    const keys = await OWNER_KEYS;
    const file = await exportFile(keys.keyId, [
      'task_dependency',
      'task',
      'directory',
      'machine',
      'epic',
    ]);
    const { user } = render();
    await openSettings(user, 'Account');
    await screen.findByRole('button', { name: 'Import' });
    await user.upload(screen.getByLabelText('Import file'), file);

    expect(await screen.findByRole('status')).toHaveTextContent('Imported 6 rows.');
    expect(world.imports.map((entry) => entry.table)).toEqual([
      'project',
      'epic',
      'machine',
      'directory',
      'task',
      'task_dependency',
    ]);
  });

  it('[web-075] sends a task with no epic to a server without epics, without the epic key', async () => {
    const keys = await OWNER_KEYS;
    const file = await exportFile(keys.keyId, [taskRecord('task-a', { epicId: null })]);
    const { user } = render();
    await openSettings(user, 'Account');
    await screen.findByRole('button', { name: 'Import' });
    await user.upload(screen.getByLabelText('Import file'), file);

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Imported 2 rows. 0 were already here and 0 were skipped.',
    );
    const sent = world.imports.find((entry) => entry.table === 'task')?.rows[0];
    expect(sent).toMatchObject({ id: 'task-a' });
    expect(sent).not.toHaveProperty('epicId');
  });

  it('[web-075] refuses a task with a proposal seen time on a server without proposal seen state', async () => {
    const keys = await OWNER_KEYS;
    const file = await exportFile(keys.keyId, [
      taskRecord('task-a', { epicId: null, proposalSeenAt: '2026-11-25T11:00:00.000Z' }),
    ]);
    const { user } = render();
    await openSettings(user, 'Account');
    await screen.findByRole('button', { name: 'Import' });
    await user.upload(screen.getByLabelText('Import file'), file);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This file holds proposal seen state, which this server does not offer. Update the server, then import the file again.',
    );
    expect(world.imports).toEqual([]);
  });

  it('[web-075] sends the rows of a task as the file has them to a server that offers its keys', async () => {
    world.features = ['board-export', 'epics', 'proposal-seen'];
    const keys = await OWNER_KEYS;
    const seen = '2026-11-25T11:00:00.000Z';
    const file = await exportFile(keys.keyId, [
      taskRecord('task-a', { proposalSeenAt: seen }),
      taskRecord('task-b', { epicId: null, proposalSeenAt: null }),
    ]);
    const { user } = render();
    await openSettings(user, 'Account');
    await screen.findByRole('button', { name: 'Import' });
    await user.upload(screen.getByLabelText('Import file'), file);

    expect(await screen.findByRole('status')).toHaveTextContent('and 0 were skipped.');
    const rows = world.imports.find((entry) => entry.table === 'task')?.rows;
    expect(rows).toEqual([
      expect.objectContaining({ id: 'task-a', epicId: EPIC_ID, proposalSeenAt: seen }),
      expect.objectContaining({ id: 'task-b', epicId: null, proposalSeenAt: null }),
    ]);
  });

  it('[web-075] sends a task naming an open question again right after the notes', async () => {
    world.features = ['board-export', 'epics'];
    const keys = await OWNER_KEYS;
    const file = await exportFile(keys.keyId, [
      taskRecord('t-plain'),
      taskRecord('t-child', { openQuestionNoteId: 'n-question' }),
      noteRecord('n-question', 't-child'),
    ]);
    const { user } = render();
    await openSettings(user, 'Account');
    await screen.findByRole('button', { name: 'Import' });
    await user.upload(screen.getByLabelText('Import file'), file);

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Imported 4 rows. 0 were already here and 0 were skipped.',
    );
    expect(world.imports.map((entry) => entry.table)).toEqual(['project', 'task', 'note', 'task']);
    expect(world.imports[3]?.rows).toEqual([
      expect.objectContaining({ id: 't-child', openQuestionNoteId: 'n-question' }),
    ]);
  });

  it('[web-075] sends a task after its parent when the parent would fall in a later request', async () => {
    const keys = await OWNER_KEYS;
    const ids = Array.from({ length: 1001 }, (_, index) => `t-${index}`);
    const file = await exportFile(
      keys.keyId,
      ids.map((id, index) =>
        taskRecord(id, { epicId: null, parentId: index === 0 ? 't-1000' : null }),
      ),
    );
    const { user } = render();
    await openSettings(user, 'Account');
    await screen.findByRole('button', { name: 'Import' });
    await user.upload(screen.getByLabelText('Import file'), file);

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Imported 1002 rows. 0 were already here and 0 were skipped.',
    );
    const first = world.imports.find((entry) => entry.table === 'task');
    expect(first?.rows).toHaveLength(1000);
    expect(first?.rows.map((row) => (row as { id: string }).id)).toContain('t-1000');
  });

  it('[web-075] sends a followed schedule and a question note before the rows that name them', async () => {
    const keys = await OWNER_KEYS;
    const file = await exportFile(keys.keyId, [
      taskRecord('t-1', { epicId: null }),
      scheduleRecord('s-following', 's-followed'),
      scheduleRecord('s-followed', null),
      noteRecord('n-answer', 't-1', 'owner', 'n-question'),
      noteRecord('n-question', 't-1'),
    ]);
    const { user } = render();
    await openSettings(user, 'Account');
    await screen.findByRole('button', { name: 'Import' });
    await user.upload(screen.getByLabelText('Import file'), file);

    expect(await screen.findByRole('status')).toHaveTextContent('and 0 were skipped.');
    const idsOf = (table: string) =>
      world.imports
        .filter((entry) => entry.table === table)
        .flatMap((entry) => entry.rows.map((row) => (row as { id: string }).id));
    expect(idsOf('schedule')).toEqual(['s-followed', 's-following']);
    expect(idsOf('note')).toEqual(['n-question', 'n-answer']);
  });

  it('[web-075] refuses a file holding epics on a server without them and imports nothing', async () => {
    const keys = await OWNER_KEYS;
    const file = await exportFile(keys.keyId, ['epic']);
    const { user } = render();
    await openSettings(user, 'Account');
    await screen.findByRole('button', { name: 'Import' });
    await user.upload(screen.getByLabelText('Import file'), file);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This file holds epics, which this server does not offer. Update the server, then import the file again.',
    );
    expect(world.imports).toEqual([]);
  });

  it('[web-075] refuses an export made with another key and imports nothing', async () => {
    const file = await exportFile('f'.repeat(16));
    const { user } = render();
    await openSettings(user, 'Account');
    await screen.findByRole('button', { name: 'Import' });
    await user.upload(screen.getByLabelText('Import file'), file);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This file was exported with a different encryption key.',
    );
    expect(world.imports).toEqual([]);
  });

  it('[web-075] refuses a file that is not an export', async () => {
    const { user } = render();
    await openSettings(user, 'Account');
    await screen.findByRole('button', { name: 'Import' });
    await user.upload(screen.getByLabelText('Import file'), new File(['hello'], 'notes.txt'));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This file is not an account export.',
    );
    expect(world.imports).toEqual([]);
  });

  it('[web-075] a file that cannot be read asks for it again and sends no request', async () => {
    const { user } = render();
    await openSettings(user, 'Account');
    await screen.findByRole('button', { name: 'Import' });
    const unreadable = new File([''], 'export.ndjson');
    unreadable.text = () => Promise.reject(new DOMException('gone', 'NotReadableError'));
    await user.upload(screen.getByLabelText('Import file'), unreadable);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This file could not be read. Choose it again.',
    );
    expect(world.imports).toEqual([]);
  });

  it('[web-075] Export is disabled while an import is held and enabled after it ends', async () => {
    let release: () => void = () => undefined;
    world.heldImports.set(
      'project',
      new Promise<void>((resolve) => {
        release = resolve;
      }),
    );
    const keys = await OWNER_KEYS;
    const file = await exportFile(keys.keyId);
    const { user } = render();
    await openSettings(user, 'Account');
    await screen.findByRole('button', { name: 'Import' });
    await user.upload(screen.getByLabelText('Import file'), file);

    await waitFor(() => expect(screen.getByRole('button', { name: 'Export' })).toBeDisabled());
    release();
    await screen.findByText(/^Imported 1 rows\./);
    expect(screen.getByRole('button', { name: 'Export' })).toBeEnabled();
  });

  it('[web-075] Import is disabled while an export is held and enabled after it ends', async () => {
    let release: () => void = () => undefined;
    world.heldExport = new Promise<void>((resolve) => {
      release = resolve;
    });
    await world.seedKeySetup();
    capture();
    const { user } = render();
    await openSettings(user, 'Account');
    await user.click(await screen.findByRole('button', { name: 'Export' }));

    await waitFor(() => expect(screen.getByRole('button', { name: 'Import' })).toBeDisabled());
    release();
    await screen.findByText(/^The export was saved\./);
    expect(screen.getByRole('button', { name: 'Import' })).toBeEnabled();
  });

  it('[web-331] inside a wrapper Your data says where to import and offers only Export', async () => {
    vi.stubGlobal('fetch', world.fetch);
    const { user } = renderApp({
      path: '/settings',
      check: world.check,
      clock: frozenClock,
      context: { pageOrigin: 'http://localhost', bridge: nativeBridge(world) },
    });
    await openSettings(user, 'Account');
    expect(await screen.findByText(IMPORT_NOT_IN_APP)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Export' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Import' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Import file')).not.toBeInTheDocument();
    expect(screen.queryByText(/Import adds what the account does not have yet/)).toBeNull();
    expect(screen.getByText(IMPORT_NOT_IN_APP).closest('[role]')).toBeNull();
  });

  it('[web-075] offers no export or import on a server without it', async () => {
    world.features = [];
    const { user } = render();
    await openSettings(user, 'Account');
    expect(await screen.findByText('This server does not offer board export.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Export' })).not.toBeInTheDocument();
  });
});

describe('Settings › Account deletion', () => {
  it('[web-075] deletes the account only once the username is typed', async () => {
    const { user } = render();
    await openSettings(user, 'Account');
    await user.click(await screen.findByRole('button', { name: 'Delete account' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(await dialog.findByRole('alert')).toHaveTextContent(/0 tasks, 0 schedules/);
    const confirm = dialog.getByRole('button', { name: 'Delete account' });
    expect(confirm).toBeDisabled();

    await user.type(dialog.getByLabelText('Type your username'), 'owne');
    expect(confirm).toBeDisabled();
    await user.type(dialog.getByLabelText('Type your username'), 'r');
    expect(confirm).toBeEnabled();
    await user.click(confirm);

    await waitFor(() => expect(world.deleted).toBe('owner'));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('[web-230] a refused deletion keeps the dialog open with its sentence in its notice and in a toast', async () => {
    world.failing.add('account-delete');
    const { user } = render();
    await openSettings(user, 'Account');
    await user.click(await screen.findByRole('button', { name: 'Delete account' }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.type(dialog.getByLabelText('Type your username'), 'owner');
    await user.click(dialog.getByRole('button', { name: 'Delete account' }));

    const sentence = 'The account could not be deleted. The server could not finish the request.';
    expect(await dialog.findByText(sentence)).toBeInTheDocument();
    expect(toastOf()).toHaveTextContent(sentence);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });
});

describe('Settings › Updates, the versions', () => {
  it('[web-076] shows the client and server versions with their commits', async () => {
    const check = async () => ({
      state: 'up' as const,
      server: serverVersion({ server: { version: '2.3.4', commit: 'abc1234' } }),
    });
    const { user } = render(check);
    await openSettings(user, 'Updates');
    const table = await screen.findByRole('table', { name: 'Versions' });
    const client = within(
      within(table).getByRole('rowheader', { name: 'Browser client' }).closest('tr')!,
    );
    expect(PART_VERSION).toBe('0.0.0');
    expect(client.getByText(/^development build/)).toBeInTheDocument();
    expect(client.queryByText('0.0.0')).toBeNull();
    expect(
      client.getByText(BUILD_COMMIT === null ? 'not reported' : shortCommit(BUILD_COMMIT)),
    ).toBeInTheDocument();
    const server = within(within(table).getByRole('rowheader', { name: 'Server' }).closest('tr')!);
    expect(server.getByText('2.3.4')).toBeInTheDocument();
    expect(server.getByText('abc1234')).toBeInTheDocument();
  });

  it('[web-272] a server at 0.0.0 reads development build with its short commit in the row, the nav footer and the copied report', async () => {
    const writeText = vi.fn(async () => undefined);
    const check = async () => ({
      state: 'up' as const,
      server: serverVersion({ server: { version: '0.0.0', commit: 'abcdef0123456' } }),
    });
    const { user } = render(check);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await openSettings(user, 'Updates');
    const table = await screen.findByRole('table', { name: 'Versions' });
    const row = within(within(table).getByRole('rowheader', { name: 'Server' }).closest('tr')!);
    expect(row.getByText('development build (abcdef0)')).toBeInTheDocument();
    expect(row.getByText('abcdef0')).toBeInTheDocument();
    expect(row.queryByText('abcdef0123456')).toBeNull();
    expect(
      screen.getByText(/^Client development build.*, server development build \(abcdef0\)$/),
    ).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Copy for a bug report' }));
    expect(writeText).toHaveBeenCalledWith(
      expect.stringContaining('Server: development build (abcdef0), commit abcdef0123456'),
    );
    expect(screen.queryByText(/0\.0\.0/)).toBeNull();
  });

  it('[web-076] says when the server reports no commit', async () => {
    const { user } = render();
    await openSettings(user, 'Updates');
    const table = await screen.findByRole('table', { name: 'Versions' });
    const row = within(within(table).getByRole('rowheader', { name: 'Server' }).closest('tr')!);
    expect(row.getByText('1.0.0')).toBeInTheDocument();
    expect(row.getByText('not reported')).toBeInTheDocument();
  });

  it('[web-076] copies the versions for a bug report and says when the browser refuses', async () => {
    const writeText = vi.fn(async () => undefined);
    const { user } = render();
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await openSettings(user, 'Updates');
    await user.click(await screen.findByRole('button', { name: 'Copy for a bug report' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Copied.');
    expect(writeText).toHaveBeenCalledWith(
      expect.stringContaining('Server: 1.0.0, commit not reported'),
    );

    writeText.mockRejectedValueOnce(new Error('denied'));
    await user.click(screen.getByRole('button', { name: 'Copy for a bug report' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The browser did not allow copying.',
    );
  });
});
