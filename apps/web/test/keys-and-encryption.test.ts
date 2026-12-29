import {
  bindings,
  decodeDataKey,
  deriveKeys,
  generateDataKey,
  open as openEnvelope,
  unwrapSlot,
  wrapSlot,
} from '@rumo/sealing';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SETUP_IMPORT_NOT_IN_APP } from '../src/keys/account-import.js';
import { DATA_KEYS_NAME, writeStoredKeys } from '../src/keys/stored-keys.js';
import { serverNamespace } from '../src/storage/index.js';
import { accountRecord, taskRecord, type AccountRowTable } from './account-rows.js';
import { fixedRegistry, nativeBridge } from './fake-board.js';
import { GOLDEN, KeyBoard, TEST_KDF } from './key-board.js';
import {
  chooseFromAccountMenu,
  inPlace,
  openSettings as openSettingsPage,
  toastOf,
} from './page-helpers.js';
import { checkReturning, renderApp, serverVersion } from './render.js';

const fault = vi.hoisted(() => ({ parse: null as Error | null, rows: null as Error | null }));

vi.mock('../src/keys/account-import.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('../src/keys/account-import.js')>();
  return {
    ...original,
    parseAccountExport: (...args: Parameters<typeof original.parseAccountExport>) => {
      if (fault.parse !== null) throw fault.parse;
      return original.parseAccountExport(...args);
    },
    importExportedRows: (...args: Parameters<typeof original.importExportedRows>) =>
      fault.rows === null ? original.importExportedRows(...args) : Promise.reject(fault.rows),
  };
});

const HOME = { id: 'srv-1', name: 'Local', url: 'http://localhost/' };
const FORBIDDEN_DETAIL = /attempt|lock(ed|out)|too many|try again in|slot|argon|decrypt|salt/i;

const open = (board: KeyBoard, options: Parameters<typeof renderApp>[0] = {}) => {
  vi.stubGlobal('fetch', board.fetch);
  return renderApp({
    check: 'real',
    inspectKeys: 'real',
    kdf: TEST_KDF,
    registry: fixedRegistry([HOME]),
    ...options,
  });
};

const storedKeys = () => serverNamespace(HOME.id).secrets.get(DATA_KEYS_NAME);

beforeEach(() => {
  vi.unstubAllGlobals();
  fault.parse = null;
  fault.rows = null;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('unlocking', () => {
  it('[web-020] a client with no stored key asks for the passphrase and opens the board with the right one', async () => {
    const board = new KeyBoard();
    const { user } = open(board);
    await user.type(await screen.findByLabelText('Passphrase'), GOLDEN.passphrase);
    await user.click(screen.getByRole('button', { name: 'Unlock' }));
    expect(await screen.findByRole('heading', { name: 'Board' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Passphrase')).toBeNull();
  });

  it('[web-020] a wrong passphrase only says it is wrong', async () => {
    const board = new KeyBoard();
    const { user } = open(board);
    await user.type(await screen.findByLabelText('Passphrase'), `${GOLDEN.passphrase} but wrong`);
    await user.click(screen.getByRole('button', { name: 'Unlock' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/^Wrong passphrase\.$/);
    expect(alert.textContent).not.toMatch(FORBIDDEN_DETAIL);
    expect(screen.queryByText(FORBIDDEN_DETAIL)).toBeNull();
    expect(await storedKeys()).toBeUndefined();
  });

  it.each([
    [
      'a server failure',
      { status: 500, code: 'internal' },
      'The server could not finish the request.',
    ],
    ['a lost connection', 'connection-lost', 'The connection to the server was lost.'],
  ] as const)('[web-343] %s while unlocking says so', async (_name, failure, reason) => {
    const board = new KeyBoard();
    const { user } = open(board);
    await user.type(await screen.findByLabelText('Passphrase'), GOLDEN.passphrase);
    board.failingGet = failure;
    await user.click(screen.getByRole('button', { name: 'Unlock' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      `Your data was not unlocked. ${reason}`,
    );
  });

  it.each([
    [
      'a server failure',
      { status: 500, code: 'internal' },
      'The server could not finish the request.',
    ],
    ['a lost connection', 'connection-lost', 'The connection to the server was lost.'],
  ] as const)('[web-343] %s while checking the key says so', async (_name, failure, reason) => {
    const board = new KeyBoard();
    board.failingMe = failure;
    open(board);
    expect((await screen.findByRole('alert')).textContent).toBe(
      `The encryption key could not be checked. ${reason}`,
    );
    expect(screen.queryByLabelText('Passphrase')).toBeNull();
  });

  it('[web-020] the keys a passphrase opens read a golden envelope', async () => {
    const dataKey = decodeDataKey(GOLDEN.sealed.dataKey);
    const board = new KeyBoard({
      setup: {
        keyId: GOLDEN.sealed.keyId,
        slots: [
          await wrapSlot(dataKey, { kind: 'passphrase', passphrase: GOLDEN.passphrase }, TEST_KDF),
        ],
      },
    });
    const { user } = open(board);
    await user.type(await screen.findByLabelText('Passphrase'), GOLDEN.passphrase);
    await user.click(screen.getByRole('button', { name: 'Unlock' }));
    await screen.findByRole('heading', { name: 'Board' });
    const stored = (await storedKeys()) as Parameters<typeof openEnvelope>[0];
    expect(stored.keyId).toBe(GOLDEN.sealed.keyId);
    expect(stored.owner).toBe(GOLDEN.owner);
    await expect(
      openEnvelope(stored, bindings.title({ task: GOLDEN.title.task }), GOLDEN.title.envelope),
    ).resolves.toBe(GOLDEN.title.plaintext);
  });
});

describe('a failed Lock', () => {
  it('[web-230] leaves the menu open with the reason under the item and raises no toast', async () => {
    const remove = vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementation(() => {
      throw new Error('The stored keys could not be removed.');
    });
    try {
      const { user } = open(new KeyBoard());
      await unlock(user);
      await screen.findByRole('heading', { name: 'Board' });
      await chooseFromAccountMenu(user, 'Lock');

      const menu = await screen.findByRole('menu');
      expect(await within(menu).findByRole('alert')).toHaveTextContent('Locking failed.');
      expect(screen.getAllByText('Locking failed.')).toHaveLength(1);
      expect(within(menu).getByRole('menuitem', { name: 'Lock' })).not.toBeDisabled();
      expect(within(menu).getByRole('menuitem', { name: 'Lock' })).not.toHaveAttribute(
        'aria-disabled',
      );
    } finally {
      remove.mockRestore();
    }
  });
});

describe('after one unlock', () => {
  it('[web-026] a restart of the client opens the server unlocked', async () => {
    const board = new KeyBoard();
    const first = open(board);
    await first.user.type(await screen.findByLabelText('Passphrase'), GOLDEN.passphrase);
    await first.user.click(screen.getByRole('button', { name: 'Unlock' }));
    await screen.findByRole('heading', { name: 'Board' });
    first.unmount();

    open(board);
    expect(await screen.findByRole('heading', { name: 'Board' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Passphrase')).toBeNull();
  });
});

const unlock = async (user: ReturnType<typeof open>['user'], passphrase = GOLDEN.passphrase) => {
  await user.type(await screen.findByLabelText('Passphrase'), passphrase);
  await user.click(screen.getByRole('button', { name: 'Unlock' }));
};

const passphraseOpens = async (board: KeyBoard, passphrase: string): Promise<boolean> =>
  unwrapSlot(board.setup?.slots ?? [], { kind: 'passphrase', passphrase }).then(
    () => true,
    () => false,
  );

describe('key setup', () => {
  const SETUP_PASSPHRASE = 'first passphrase here';

  const fill = async (
    user: ReturnType<typeof open>['user'],
    passphrase: string,
    confirmation: string,
  ) => {
    await user.type(await screen.findByLabelText('Passphrase'), passphrase);
    await user.type(screen.getByLabelText('Confirm passphrase'), confirmation);
    await user.click(screen.getByRole('checkbox', { name: /first time/i }));
  };

  it('[web-331] inside a wrapper Set up encryption says where to import and offers no import', async () => {
    const board = new KeyBoard({ setup: null });
    open(board, { context: { pageOrigin: 'http://localhost', bridge: nativeBridge(board) } });
    expect(await screen.findByText(SETUP_IMPORT_NOT_IN_APP)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Import an account export instead' }),
    ).not.toBeInTheDocument();
    expect(screen.getByText(SETUP_IMPORT_NOT_IN_APP).closest('[role]')).toBeNull();
  });

  it('[web-019] two different passphrases are refused and nothing is created', async () => {
    const board = new KeyBoard({ setup: null });
    const { user } = open(board);
    await fill(user, SETUP_PASSPHRASE, 'a different passphrase');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/match/i);
    expect(screen.queryByLabelText('Recovery key')).toBeNull();
    expect(board.setup).toBeNull();
  });

  it('[web-019] a passphrase that is too short is refused with the length asked for', async () => {
    const board = new KeyBoard({ setup: null });
    const { user } = open(board);
    await fill(user, 'short', 'short');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/at least 14 characters/);
    expect(board.setup).toBeNull();
  });

  it('[web-019] the first-time box is needed before the key is created', async () => {
    const { user } = open(new KeyBoard({ setup: null }));
    await user.type(await screen.findByLabelText('Passphrase'), SETUP_PASSPHRASE);
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
  });

  it('[web-019] the recovery key is shown once and Done waits for the stored box', async () => {
    const board = new KeyBoard({ setup: null });
    const { user, unmount } = open(board);
    await fill(user, SETUP_PASSPHRASE, SETUP_PASSPHRASE);
    await user.click(screen.getByRole('button', { name: 'Continue' }));

    const field = await screen.findByLabelText('Recovery key');
    const recoveryKey = (field as HTMLInputElement).value;
    expect(recoveryKey).toMatch(/^([0-9A-Z]{4}-){13}[0-9A-Z]{4}$/);
    await expect(
      unwrapSlot(board.setup?.slots ?? [], { kind: 'recovery', recoveryKey }),
    ).resolves.toHaveLength(32);
    await expect(passphraseOpens(board, SETUP_PASSPHRASE)).resolves.toBe(true);

    const done = screen.getByRole('button', { name: 'Done' });
    expect(done).toBeDisabled();
    await user.click(screen.getByRole('checkbox', { name: /stored/i }));
    expect(done).toBeEnabled();
    await user.click(done);
    expect(await screen.findByRole('heading', { name: 'Board' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Recovery key')).toBeNull();
    expect(document.body.innerHTML).not.toContain(recoveryKey);
    unmount();

    open(board);
    expect(await screen.findByRole('heading', { name: 'Board' })).toBeInTheDocument();
    expect(document.body.innerHTML).not.toContain(recoveryKey);
  });

  it('[web-393] a Done the browser cannot store says so in a notice without a toast, and a second Done opens the board', async () => {
    const board = new KeyBoard({ setup: null });
    const { user } = open(board);
    await fill(user, SETUP_PASSPHRASE, SETUP_PASSPHRASE);
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByLabelText('Recovery key');
    await user.click(screen.getByRole('checkbox', { name: /stored/i }));
    const refuse = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(() => {
      throw new Error('The browser refused the write.');
    });
    try {
      await user.click(screen.getByRole('button', { name: 'Done' }));

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'The key was not stored on this device. An unexpected error stopped it.',
      );
      expect(() => toastOf()).toThrow('no toast on screen');
      expect(screen.getByRole('button', { name: 'Done' })).toBeEnabled();

      await user.click(screen.getByRole('button', { name: 'Done' }));
      expect(await screen.findByRole('heading', { name: 'Board' })).toBeInTheDocument();
    } finally {
      refuse.mockRestore();
    }
  });

  describe('copying the recovery key', () => {
    const REFUSED = 'The browser did not allow copying. Select the key and copy it.';

    const reachRecoveryKey = async (user: ReturnType<typeof open>['user']) => {
      await fill(user, SETUP_PASSPHRASE, SETUP_PASSPHRASE);
      await user.click(screen.getByRole('button', { name: 'Continue' }));
      return (await screen.findByLabelText('Recovery key')) as HTMLInputElement;
    };

    afterEach(() => {
      Reflect.deleteProperty(navigator, 'clipboard');
    });

    it('[web-260] Copy key puts the shown recovery key on the clipboard without ticking the stored box', async () => {
      const writeText = vi.fn(async () => undefined);
      const { user } = open(new KeyBoard({ setup: null }));
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
      const field = await reachRecoveryKey(user);
      await user.click(screen.getByRole('button', { name: 'Copy key' }));
      await waitFor(() => expect(writeText).toHaveBeenCalledWith(field.value));
      expect(screen.queryByRole('alert')).toBeNull();
      expect(screen.getByRole('checkbox', { name: /stored/i })).not.toBeChecked();
    });

    it('[web-260] a refused copy says so under the field and keeps the key', async () => {
      const writeText = vi.fn(async () => Promise.reject(new Error('denied')));
      const { user } = open(new KeyBoard({ setup: null }));
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
      const field = await reachRecoveryKey(user);
      await user.click(screen.getByRole('button', { name: 'Copy key' }));
      expect(await screen.findByRole('alert')).toHaveTextContent(REFUSED);
      expect(field.value).not.toBe('');
    });

    it('[web-260] a browser without a clipboard says so the same way', async () => {
      const { user } = open(new KeyBoard({ setup: null }));
      Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
      await reachRecoveryKey(user);
      await user.click(screen.getByRole('button', { name: 'Copy key' }));
      expect(await screen.findByRole('alert')).toHaveTextContent(REFUSED);
    });
  });

  it.each([
    [
      'a server failure',
      { status: 500, code: 'internal' },
      'The server could not finish the request.',
    ],
    ['a lost connection', 'connection-lost', 'The connection to the server was lost.'],
  ] as const)('[web-343] %s while creating the key says so', async (_name, failure, reason) => {
    const board = new KeyBoard({ setup: null });
    board.failingSetup = failure;
    const { user } = open(board);
    await fill(user, SETUP_PASSPHRASE, SETUP_PASSPHRASE);
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      `Encryption was not set up. ${reason}`,
    );
  });

  it('[web-019] a key another tab already created is reported and the unlock screen follows', async () => {
    const board = new KeyBoard({ setup: null });
    const { user } = open(board);
    await fill(user, SETUP_PASSPHRASE, SETUP_PASSPHRASE);
    board.setup = JSON.parse(JSON.stringify(GOLDEN.setup));
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('button', { name: 'Unlock' })).toBeInTheDocument();
    expect(screen.getByLabelText('Passphrase')).toBeInTheDocument();
  });
});

describe('recovery key', () => {
  const NEW_PASSPHRASE = 'a brand new passphrase';

  const openRecovery = async (board: KeyBoard) => {
    const view = open(board);
    await view.user.click(await screen.findByRole('button', { name: /recovery key instead/i }));
    return view;
  };

  it('[web-021] the recovery key opens the data together with a new passphrase', async () => {
    const board = new KeyBoard();
    const { user } = await openRecovery(board);
    await user.type(screen.getByLabelText('Recovery key'), GOLDEN.recoveryKey);
    await user.type(screen.getByLabelText('New passphrase'), NEW_PASSPHRASE);
    await user.type(screen.getByLabelText('Confirm new passphrase'), NEW_PASSPHRASE);
    await user.click(screen.getByRole('button', { name: /set passphrase/i }));

    expect(await screen.findByRole('heading', { name: 'Board' })).toBeInTheDocument();
    await expect(passphraseOpens(board, NEW_PASSPHRASE)).resolves.toBe(true);
    await expect(passphraseOpens(board, GOLDEN.passphrase)).resolves.toBe(false);
    await expect(
      unwrapSlot(board.setup?.slots ?? [], { kind: 'recovery', recoveryKey: GOLDEN.recoveryKey }),
    ).resolves.toHaveLength(32);
    expect(board.setup?.keyId).toBe(GOLDEN.keyId);
  });

  it('[web-021] the recovery key alone does not unlock: a new passphrase is required', async () => {
    const board = new KeyBoard();
    const { user } = await openRecovery(board);
    await user.type(screen.getByLabelText('Recovery key'), GOLDEN.recoveryKey);
    await user.click(screen.getByRole('button', { name: /set passphrase/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/at least 14 characters/);
    expect(board.calls.some((call) => call.path.endsWith('/keys/replace-slots'))).toBe(false);
    expect(await storedKeys()).toBeUndefined();
  });

  it('[web-021] a new passphrase typed twice differently is refused', async () => {
    const board = new KeyBoard();
    const { user } = await openRecovery(board);
    await user.type(screen.getByLabelText('Recovery key'), GOLDEN.recoveryKey);
    await user.type(screen.getByLabelText('New passphrase'), NEW_PASSPHRASE);
    await user.type(screen.getByLabelText('Confirm new passphrase'), `${NEW_PASSPHRASE}!`);
    await user.click(screen.getByRole('button', { name: /set passphrase/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/match/i);
  });

  it.each([
    [
      'a server failure',
      { status: 500, code: 'internal' },
      'The server could not finish the request.',
    ],
    [
      'a key the server holds for another',
      { status: 403, code: 'forbidden' },
      'This server holds another encryption key for your account.',
    ],
  ] as const)(
    '[web-343] %s while setting the new passphrase says so',
    async (_name, failure, reason) => {
      const board = new KeyBoard();
      board.failingReplace = failure;
      const { user } = await openRecovery(board);
      await user.type(screen.getByLabelText('Recovery key'), GOLDEN.recoveryKey);
      await user.type(screen.getByLabelText('New passphrase'), NEW_PASSPHRASE);
      await user.type(screen.getByLabelText('Confirm new passphrase'), NEW_PASSPHRASE);
      await user.click(screen.getByRole('button', { name: /set passphrase/i }));
      expect((await screen.findByRole('alert')).textContent).toBe(
        `The new passphrase was not set. ${reason}`,
      );
    },
  );

  it('[web-021] a wrong recovery key changes nothing', async () => {
    const board = new KeyBoard();
    const before = JSON.stringify(board.setup);
    const { user } = await openRecovery(board);
    const wrong = GOLDEN.recoveryKey.replace(/^D9ZY/, 'D9ZZ');
    await user.type(screen.getByLabelText('Recovery key'), wrong);
    await user.type(screen.getByLabelText('New passphrase'), NEW_PASSPHRASE);
    await user.type(screen.getByLabelText('Confirm new passphrase'), NEW_PASSPHRASE);
    await user.click(screen.getByRole('button', { name: /set passphrase/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/recovery key/i);
    expect(JSON.stringify(board.setup)).toBe(before);
  });
});

describe('stored key does not match the server', () => {
  const storeKeyFor = async (owner: string) => {
    await writeStoredKeys(HOME.id, await deriveKeys(generateDataKey(), owner));
  };

  it('[web-022] a key of another key id blocks the board until FORGET is typed', async () => {
    await storeKeyFor(GOLDEN.owner);
    const board = new KeyBoard();
    const { user } = open(board);
    const region = await screen.findByRole('region', { name: /stored key does not match/i });
    expect(region).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Board' })).toBeNull();
    const forget = screen.getByRole('button', { name: 'Forget key' });
    expect(forget).toBeDisabled();

    await user.type(screen.getByLabelText(/type forget/i), 'forget');
    expect(forget).toBeDisabled();
    await user.clear(screen.getByLabelText(/type forget/i));
    await user.type(screen.getByLabelText(/type forget/i), 'FORGET');
    expect(forget).toBeEnabled();
    await user.click(forget);

    expect(await screen.findByLabelText('Passphrase')).toBeInTheDocument();
    expect(await storedKeys()).toBeUndefined();
  });

  it('[web-170] the warning is an alert in the danger tone with its two sentences', async () => {
    await storeKeyFor(GOLDEN.owner);
    open(new KeyBoard());
    const region = await screen.findByRole('region', { name: /stored key does not match/i });
    const notice = within(region).getByRole('alert');
    expect(notice).toHaveAttribute('data-tone', 'danger');
    expect(notice).toHaveTextContent(
      'The key saved on this device does not belong to the account this server now answers with. Nothing can be read until the saved key is forgotten.',
    );
    expect(within(region).queryByRole('status')).toBeNull();
  });

  it('[web-022] a key of another owner is blocked the same way', async () => {
    await storeKeyFor('somebody-else');
    const { user } = open(new KeyBoard());
    expect(await screen.findByRole('region', { name: /stored key does not match/i })).toBeVisible();
    await user.type(screen.getByLabelText(/type forget/i), 'FORGET');
    await user.click(screen.getByRole('button', { name: 'Forget key' }));
    expect(await screen.findByLabelText('Passphrase')).toBeInTheDocument();
  });

  it('[web-022] a server that holds no key at all also blocks a stored one', async () => {
    await storeKeyFor(GOLDEN.owner);
    open(new KeyBoard({ setup: null }));
    expect(await screen.findByRole('region', { name: /stored key does not match/i })).toBeVisible();
  });

  it('[web-022] the key the server reports opens the board with no screen in between', async () => {
    const dataKey = generateDataKey();
    const keys = await deriveKeys(dataKey, GOLDEN.owner);
    await writeStoredKeys(HOME.id, keys);
    open(
      new KeyBoard({
        setup: {
          keyId: keys.keyId,
          slots: [
            await wrapSlot(
              dataKey,
              { kind: 'passphrase', passphrase: GOLDEN.passphrase },
              TEST_KDF,
            ),
          ],
        },
      }),
    );
    expect(await screen.findByRole('heading', { name: 'Board' })).toBeInTheDocument();
  });
});

describe('storage of keys', () => {
  it('[web-025] the derived keys are non-extractable, held per server, and the passphrase and data key are in no store', async () => {
    const dataKey = decodeDataKey(GOLDEN.sealed.dataKey);
    const board = new KeyBoard({
      setup: {
        keyId: GOLDEN.sealed.keyId,
        slots: [
          await wrapSlot(dataKey, { kind: 'passphrase', passphrase: GOLDEN.passphrase }, TEST_KDF),
        ],
      },
    });
    const { user } = open(board);
    await unlock(user);
    await screen.findByRole('heading', { name: 'Board' });

    expect((await indexedDB.databases()).map((entry) => entry.name)).toEqual([`rumo:${HOME.id}`]);
    const namespace = serverNamespace(HOME.id);
    expect(await namespace.secrets.names()).toEqual([DATA_KEYS_NAME]);
    const stored = (await namespace.secrets.get(DATA_KEYS_NAME)) as Record<string, unknown>;
    expect(Object.keys(stored).sort()).toEqual([
      'content',
      'index',
      'keyId',
      'owner',
      'transcript',
    ]);
    for (const name of ['content', 'index', 'transcript']) {
      const key = stored[name] as CryptoKey;
      expect(key.extractable).toBe(false);
      await expect(crypto.subtle.exportKey('raw', key)).rejects.toThrow();
    }

    const everything = [
      JSON.stringify(stored),
      ...Object.keys(localStorage).map((key) => `${key}=${localStorage.getItem(key)}`),
      ...Object.keys(sessionStorage).map((key) => `${key}=${sessionStorage.getItem(key)}`),
    ].join('\n');
    expect(everything).not.toContain(GOLDEN.passphrase);
    expect(everything).not.toContain(GOLDEN.sealed.dataKey.slice('abk1_'.length));
  });

  it('[web-025] a stored key that is extractable is not trusted', async () => {
    const raw = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, [
      'encrypt',
    ]);
    await serverNamespace(HOME.id).secrets.put(DATA_KEYS_NAME, {
      owner: GOLDEN.owner,
      keyId: GOLDEN.keyId,
      content: raw,
      transcript: raw,
      index: raw,
    });
    open(new KeyBoard());
    expect(await screen.findByLabelText('Passphrase')).toBeInTheDocument();
  });

  it('[web-025] each server keeps its keys in its own database', async () => {
    const other = serverNamespace('srv-other');
    await other.secrets.put(DATA_KEYS_NAME, 'not this server');
    const { user } = open(new KeyBoard());
    await unlock(user);
    await screen.findByRole('heading', { name: 'Board' });
    expect(await other.secrets.get(DATA_KEYS_NAME)).toBe('not this server');
    expect((await indexedDB.databases()).map((entry) => entry.name).sort()).toEqual([
      'rumo:srv-1',
      'rumo:srv-other',
    ]);
  });
});

describe('Settings › Encryption', () => {
  const NEXT = 'a brand new passphrase';
  const openSettings = async (board: KeyBoard) => {
    const view = open(board);
    await unlock(view.user);
    await view.user.click(await screen.findByRole('link', { name: 'Settings' }));
    await openSettingsPage(view.user, 'Encryption');
    return view;
  };

  it('[web-582] shows the key id in full and what opens the key', async () => {
    await openSettings(new KeyBoard());
    expect(await screen.findByText(GOLDEN.keyId)).toBeInTheDocument();
    expect(await screen.findByText('Passphrase', { selector: '.rumo-key-slot' })).toBeVisible();
    expect(screen.getByText('Recovery key', { selector: '.rumo-key-slot' })).toBeVisible();
  });

  it('[web-004] Lock on the page removes the stored keys and asks for the passphrase', async () => {
    const { user } = await openSettings(new KeyBoard());
    expect(await storedKeys()).toBeDefined();
    expect(
      screen.getByText(
        'Lock removes the key, the cached data, pending changes and drafts from this device.',
      ),
    ).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Lock' }));

    expect(await screen.findByLabelText('Passphrase')).toBeInTheDocument();
    expect(await storedKeys()).toBeUndefined();
  });

  it('[web-230] a failed Lock on the page shows its reason in the card', async () => {
    const remove = vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementation(() => {
      throw new Error('The stored keys could not be removed.');
    });
    try {
      const { user } = await openSettings(new KeyBoard());
      await user.click(await screen.findByRole('button', { name: 'Lock' }));

      const card = screen.getByRole('region', { name: 'Unlocked on this device' });
      expect(await within(card).findByRole('alert')).toHaveTextContent('Locking failed.');
    } finally {
      remove.mockRestore();
    }
  });

  const fillChange = async (
    user: ReturnType<typeof open>['user'],
    current: string,
    next: string,
    confirmation: string = next,
  ) => {
    await user.type(screen.getByLabelText('Current passphrase'), current);
    await user.type(screen.getByLabelText('New passphrase'), next);
    await user.type(screen.getByLabelText('Confirm new passphrase'), confirmation);
    await user.click(screen.getByRole('button', { name: 'Change passphrase' }));
  };

  it('[web-024] the passphrase changes with the current one and only the new one opens afterwards', async () => {
    const board = new KeyBoard();
    const { user } = await openSettings(board);
    await fillChange(user, GOLDEN.passphrase, NEXT);
    expect(await screen.findByRole('status')).toHaveTextContent('Passphrase changed.');
    await expect(passphraseOpens(board, NEXT)).resolves.toBe(true);
    await expect(passphraseOpens(board, GOLDEN.passphrase)).resolves.toBe(false);
    expect(board.setup?.slots.map((slot) => slot.kind)).toEqual(['passphrase', 'recovery']);
    expect(board.setup?.keyId).toBe(GOLDEN.keyId);
  });

  it('[web-024] the new passphrase field states the minimum length', async () => {
    const { user } = await openSettings(new KeyBoard());
    expect(await screen.findByText('At least 14 characters.')).toBeInTheDocument();
    expect(user).toBeDefined();
  });

  it('[web-024] a wrong current passphrase only says it is wrong and changes nothing', async () => {
    const board = new KeyBoard();
    const before = JSON.stringify(board.setup);
    const { user } = await openSettings(board);
    await fillChange(user, 'not the current one', NEXT);
    expect(await screen.findByRole('alert')).toHaveTextContent(/^Wrong passphrase\.$/);
    expect(screen.getByLabelText('Current passphrase')).toBeInvalid();
    expect(screen.getByLabelText('New passphrase')).toBeValid();
    expect(JSON.stringify(board.setup)).toBe(before);
  });

  it('[web-024] a new passphrase confirmed differently is refused before anything is sent', async () => {
    const board = new KeyBoard();
    const { user } = await openSettings(board);
    await fillChange(user, GOLDEN.passphrase, NEXT, `${NEXT}!`);
    expect(await screen.findByRole('alert')).toHaveTextContent(/match/i);
    expect(screen.getByLabelText('Confirm new passphrase')).toBeInvalid();
    expect(() => toastOf()).toThrow('no toast on screen');
    expect(board.calls.some((call) => call.path.endsWith('/keys/replace-slots'))).toBe(false);
  });

  it('[web-024] says every field that is wrong at once and puts the focus on the first', async () => {
    const board = new KeyBoard();
    const { user } = await openSettings(board);
    await user.click(await screen.findByRole('button', { name: 'Change passphrase' }));
    expect(screen.getAllByRole('alert').map((alert) => alert.textContent)).toEqual([
      'Enter your current passphrase.',
      'A passphrase needs at least 14 characters.',
      'Confirm the new passphrase.',
    ]);
    expect(screen.getByLabelText('Current passphrase')).toHaveFocus();
    expect(board.calls.some((call) => call.path.endsWith('/keys/replace-slots'))).toBe(false);
  });

  it('[web-230] a refused change says so in the form notice and in a toast', async () => {
    const board = new KeyBoard();
    board.failingReplace = { status: 500, code: 'internal' };
    const { user } = await openSettings(board);
    await fillChange(user, GOLDEN.passphrase, NEXT);

    const sentence =
      'The passphrase could not be changed. The server could not finish the request.';
    expect(await inPlace(sentence)).toBeInTheDocument();
    expect(toastOf()).toHaveTextContent(sentence);
    expect(screen.getByLabelText('Current passphrase')).toBeValid();
  });

  it('[web-310] a change refused with another key on the server says whose key it is', async () => {
    const board = new KeyBoard();
    board.failingReplace = { status: 403, code: 'forbidden' };
    const { user } = await openSettings(board);
    await fillChange(user, GOLDEN.passphrase, NEXT);

    const sentence =
      'The passphrase could not be changed. This server holds another encryption key for your account.';
    expect(await inPlace(sentence)).toBeInTheDocument();
    expect(toastOf()).toHaveTextContent(sentence);
  });

  it('[web-235] a key slot that cannot be opened in this browser shows its line and raises no toast', async () => {
    const board = new KeyBoard();
    const { user } = await openSettings(board);
    const slot = board.setup?.slots.find((candidate) => candidate.kind === 'passphrase');
    if (slot?.kind !== 'passphrase') throw new Error('no passphrase slot');
    slot.salt = 'A'.repeat(85);
    await fillChange(user, GOLDEN.passphrase, NEXT);

    expect(await inPlace('This key slot is not valid.')).toBeInTheDocument();
    expect(() => toastOf()).toThrow('no toast on screen');
    expect(board.calls.some((call) => call.path.endsWith('/keys/replace-slots'))).toBe(false);
  });

  it('[web-024] a context opened later takes only the new passphrase', async () => {
    const board = new KeyBoard();
    const first = await openSettings(board);
    await fillChange(first.user, GOLDEN.passphrase, NEXT);
    await screen.findByRole('status');
    first.unmount();
    await serverNamespace(HOME.id).destroy();

    const second = open(board);
    await unlock(second.user, GOLDEN.passphrase);
    expect(await screen.findByRole('alert')).toHaveTextContent(/^Wrong passphrase\.$/);
    await second.user.clear(screen.getByLabelText('Passphrase'));
    await second.user.type(screen.getByLabelText('Passphrase'), NEXT);
    await second.user.click(screen.getByRole('button', { name: 'Unlock' }));
    await waitFor(() => expect(screen.queryByLabelText('Passphrase')).toBeNull());
    expect(await screen.findByRole('heading', { name: 'Board' })).toBeInTheDocument();
  });
});

describe('account export at setup', () => {
  const NOW = '2026-11-25T08:00:00.000Z';
  const PROJECT = '5b2c7a52-6f0d-4c1e-9f2c-2f0f6a3f3a11';
  const SEALED = 'abe1.Ymn-iyFdLkBxtDTNPwhDo0fxh9VYZBLxTKJTpjBOPAoAr7WEe3rDpTCh_YHhOweRNW1WNw';

  const exportText = (
    owner: string = GOLDEN.owner,
    withKey = true,
    extra: readonly (AccountRowTable | object)[] = [],
  ): string =>
    [
      {
        format: 'rumo-export',
        version: 1,
        createdAt: NOW,
        source: { kind: 'api', version: '1.0.0' },
      },
      {
        owner,
        table: 'user',
        row: {
          createdAt: NOW,
          keyId: withKey ? GOLDEN.setup.keyId : null,
          keySlots: withKey ? GOLDEN.setup.slots : null,
          source: null,
        },
      },
      {
        owner,
        table: 'project',
        row: {
          id: PROJECT,
          name: SEALED,
          icon: null,
          position: 0,
          isDefault: true,
          archivedAt: null,
          createdAt: NOW,
          updatedAt: NOW,
        },
      },
      ...extra.map((entry) => (typeof entry === 'string' ? accountRecord(entry, owner) : entry)),
    ]
      .map((line) => JSON.stringify(line))
      .join('\n');

  const chooseExport = async (
    user: ReturnType<typeof open>['user'],
    text: string | File,
    passphrase: string = GOLDEN.passphrase,
  ) => {
    await user.click(await screen.findByRole('button', { name: /import an account export/i }));
    await user.upload(
      screen.getByLabelText('Account export file'),
      typeof text === 'string'
        ? new File([text], 'account.ndjson', { type: 'application/x-ndjson' })
        : text,
    );
    await user.type(screen.getByLabelText('Passphrase of the export'), passphrase);
    await user.click(screen.getByRole('button', { name: 'Import' }));
  };

  it('[web-023] setup offers importing an export, which restores the key and the rows', async () => {
    const board = new KeyBoard({ setup: null });
    const { user } = open(board);
    await chooseExport(user, exportText());
    expect(await screen.findByRole('heading', { name: 'Board' })).toBeInTheDocument();
    expect(board.setup?.keyId).toBe(GOLDEN.keyId);
    await expect(passphraseOpens(board, GOLDEN.passphrase)).resolves.toBe(true);
    expect(board.imported).toEqual([
      { table: 'project', keyId: GOLDEN.keyId, rows: [expect.objectContaining({ id: PROJECT })] },
    ]);
    const stored = (await storedKeys()) as { keyId: string };
    expect(stored.keyId).toBe(GOLDEN.keyId);
  });

  it('[web-023] an import that skipped rows shows its totals and opens the board only on Done', async () => {
    const board = new KeyBoard({ setup: null });
    board.skipping.add('project');
    const { user } = open(board);
    await chooseExport(user, exportText());
    const notice = await screen.findByRole('status');
    expect(notice).toHaveTextContent('Imported 0 rows. 0 were already here and 1 were skipped.');
    expect(notice).toHaveAttribute('data-tone', 'warn');
    expect(
      screen.getByText(/Your key is restored\. Skipped rows are ones this server did not accept\./),
    ).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Board' })).toBeNull();
    expect(screen.queryByLabelText('Account export file')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Import' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Done' }));
    expect(await screen.findByRole('heading', { name: 'Board' })).toBeInTheDocument();
    const stored = (await storedKeys()) as { keyId: string };
    expect(stored.keyId).toBe(GOLDEN.keyId);
  });

  describe('an import that stops after the key is stored', () => {
    const STOPPED =
      'The import stopped before it finished. The server could not finish the request. The rows already imported are kept. Import the same file again to add the rest.';
    const RESTORED = 'Your key is restored on this server.';

    const stoppedBoard = () => {
      const board = new KeyBoard({ setup: null });
      board.chosenImportFailures.set('task', { status: 500, code: 'internal' });
      const extra = [taskRecord('task-a', { epicId: null }, GOLDEN.owner)];
      return { board, text: exportText(GOLDEN.owner, true, extra) };
    };

    it('[web-023] an import that stops after the key is stored keeps the form and offers the board', async () => {
      const { board, text } = stoppedBoard();
      const { user } = open(board);
      await chooseExport(user, text);
      expect(await screen.findByRole('alert')).toHaveTextContent(STOPPED);
      expect(screen.getByText(new RegExp(`^${RESTORED}`))).toHaveTextContent(
        'Your key is restored on this server. You can also open the board now and import the same file later in Settings, under Account.',
      );
      expect(screen.getByLabelText('Account export file')).toBeInTheDocument();
      expect(screen.getByLabelText('Passphrase of the export')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
      expect(screen.getByRole('button', { name: 'Open the board' })).toBeInTheDocument();
      expect(board.setup?.keyId).toBe(GOLDEN.keyId);
      expect(await storedKeys()).toBeUndefined();
    });

    it('[web-023] a refusal no retry can fix says so and focuses Open the board', async () => {
      const { board, text } = stoppedBoard();
      board.chosenImportFailures.set('task', { status: 403, code: 'forbidden' });
      const { user } = open(board);
      await chooseExport(user, text);
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'The import stopped before it finished. This server holds another encryption key for your account. The rows already imported are kept. Importing the same file again stops at the same place.',
      );
      const openBoard = screen.getByRole('button', { name: 'Open the board' });
      await waitFor(() => expect(openBoard).toHaveFocus());
    });

    it('[web-023] a server that needs a newer app says to update it and focuses Open the board', async () => {
      const { board, text } = stoppedBoard();
      board.chosenImportFailures.set('task', { status: 412, code: 'precondition-failed' });
      const { user } = open(board);
      await chooseExport(user, text);
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'The import stopped before it finished. This server needs a newer version of this app. The rows already imported are kept. Update this app, then import the same file to add the rest.',
      );
      const openBoard = screen.getByRole('button', { name: 'Open the board' });
      await waitFor(() => expect(openBoard).toHaveFocus());
    });

    it('[web-023] a lost connection while sending rows says so and focuses Import', async () => {
      const { board, text } = stoppedBoard();
      board.chosenImportFailures.set('task', 'connection-lost');
      const { user } = open(board);
      await chooseExport(user, text);
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'The import stopped before it finished. The connection to the server was lost. The rows already imported are kept. Import the same file again to add the rest.',
      );
      await waitFor(() => expect(screen.getByRole('button', { name: 'Import' })).toHaveFocus());
    });

    it('[web-023] a retry whose key request loses the connection says the import stopped, not that nothing was imported', async () => {
      const { board, text } = stoppedBoard();
      const { user } = open(board);
      await chooseExport(user, text);
      await screen.findByText(new RegExp(`^${RESTORED}`));
      board.chosenImportFailures.clear();
      board.failingSetup = 'connection-lost';
      await user.click(screen.getByRole('button', { name: 'Import' }));
      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent(
        'The import stopped before it finished. The connection to the server was lost. The rows already imported are kept. Import the same file again to add the rest.',
      );
      expect(alert).not.toHaveTextContent('Nothing was imported');
      await waitFor(() => expect(screen.getByRole('button', { name: 'Import' })).toHaveFocus());
    });

    it('[web-023] importing the same file again after it stopped adds the rest and opens the board', async () => {
      const { board, text } = stoppedBoard();
      const { user } = open(board);
      await chooseExport(user, text);
      await screen.findByText(new RegExp(`^${RESTORED}`));
      board.chosenImportFailures.clear();
      const texts: string[] = [];
      const watch = new MutationObserver(() => {
        texts.push(document.body.textContent ?? '');
      });
      watch.observe(document.body, { childList: true, subtree: true, characterData: true });
      await user.click(screen.getByRole('button', { name: 'Import' }));
      expect(await screen.findByRole('heading', { name: 'Board' })).toBeInTheDocument();
      watch.disconnect();
      expect(texts.some((entry) => entry.includes('already set up'))).toBe(false);
      expect(board.imported.map((entry) => entry.table)).toContain('task');
      const stored = (await storedKeys()) as { keyId: string };
      expect(stored.keyId).toBe(GOLDEN.keyId);
    });

    const hold = (board: KeyBoard, table: string): (() => void) => {
      let release: () => void = () => undefined;
      board.heldImports.set(
        table,
        new Promise<void>((resolve) => {
          release = resolve;
        }),
      );
      return release;
    };

    it('[web-023] a held import shows its table and a bar after a second, then the second task pass', async () => {
      const board = new KeyBoard({ setup: null });
      const releaseTasks = hold(board, 'task');
      const { user } = open(board);
      await chooseExport(
        user,
        exportText(GOLDEN.owner, true, [
          taskRecord('task-a', { epicId: null, openQuestionNoteId: 'note-a' }, GOLDEN.owner),
        ]),
      );
      expect(
        await screen.findByText('Importing tasks: 1 of 2 rows', {}, { timeout: 3000 }),
      ).toHaveAttribute('role', 'status');
      expect(screen.getByRole('progressbar', { name: 'Import progress' })).toBeInTheDocument();
      releaseTasks();
      const releasePass = hold(board, 'task');
      expect(
        await screen.findByText('Restoring open questions: 2 of 2 rows', {}, { timeout: 3000 }),
      ).toBeInTheDocument();
      releasePass();
      expect(await screen.findByRole('heading', { name: 'Board' })).toBeInTheDocument();
    });

    it('[web-023] a first import still running keeps Back and shows neither the restored line nor Open the board', async () => {
      const board = new KeyBoard({ setup: null });
      const release = hold(board, 'task');
      const { user } = open(board);
      await chooseExport(
        user,
        exportText(GOLDEN.owner, true, [taskRecord('task-a', { epicId: null }, GOLDEN.owner)]),
      );
      await waitFor(() => expect(board.setup?.keyId).toBe(GOLDEN.keyId));
      expect(screen.getByRole('button', { name: 'Back' })).toBeDisabled();
      expect(screen.queryByText(new RegExp(`^${RESTORED}`))).toBeNull();
      expect(screen.queryByRole('button', { name: 'Open the board' })).toBeNull();
      release();
      expect(await screen.findByRole('heading', { name: 'Board' })).toBeInTheDocument();
    });

    it('[web-023] a retry still running keeps the restored line, no Back and a disabled Open the board', async () => {
      const { board, text } = stoppedBoard();
      const { user } = open(board);
      await chooseExport(user, text);
      await screen.findByText(new RegExp(`^${RESTORED}`));
      board.chosenImportFailures.clear();
      const release = hold(board, 'task');
      await user.click(screen.getByRole('button', { name: 'Import' }));
      await waitFor(() => expect(board.imported.map((entry) => entry.table)).toContain('project'));
      expect(screen.getByText(new RegExp(`^${RESTORED}`))).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
      expect(screen.getByRole('button', { name: 'Open the board' })).toBeDisabled();
      release();
      expect(await screen.findByRole('heading', { name: 'Board' })).toBeInTheDocument();
    });

    it('[web-023] opening the board after an import stopped adopts the restored key', async () => {
      const { board, text } = stoppedBoard();
      const { user } = open(board);
      await chooseExport(user, text);
      await user.click(await screen.findByRole('button', { name: 'Open the board' }));
      expect(await screen.findByRole('heading', { name: 'Board' })).toBeInTheDocument();
      const stored = (await storedKeys()) as { keyId: string };
      expect(stored.keyId).toBe(GOLDEN.keyId);
    });

    it('[web-023] an account that already holds another key imports nothing and asks for its passphrase', async () => {
      const board = new KeyBoard({ setup: null });
      const { user } = open(board);
      await user.click(await screen.findByRole('button', { name: /import an account export/i }));
      await user.upload(
        screen.getByLabelText('Account export file'),
        new File([exportText()], 'account.ndjson', { type: 'application/x-ndjson' }),
      );
      await user.type(screen.getByLabelText('Passphrase of the export'), GOLDEN.passphrase);
      board.setup = { ...GOLDEN.setup, keyId: 'ffffffffffffffff' };
      await user.click(screen.getByRole('button', { name: 'Import' }));
      expect(await screen.findByRole('heading', { name: 'Enter your passphrase' })).toBeVisible();
      expect(board.imported).toEqual([]);
    });
  });

  it('[web-361] at Set up encryption the same failure reads as the not-started sentence before the key is stored and as the stopped sentence after', async () => {
    const board = new KeyBoard({ setup: null });
    fault.parse = new Error('raw words of a bug');
    const { user } = open(board);
    await chooseExport(user, exportText());

    const before = await screen.findByRole('alert');
    expect(before).toHaveTextContent(
      /^The import could not start\. An unexpected error stopped it\. Nothing was imported\. Import the file again\.$/,
    );
    expect(before.closest('.rumo-toasts')).toBeNull();
    expect(screen.queryByText(/raw words of a bug/)).toBeNull();
    expect(board.setup).toBeNull();

    fault.parse = null;
    fault.rows = new Error('raw words of a bug');
    await user.click(screen.getByRole('button', { name: 'Import' }));
    await waitFor(() => expect(board.setup?.keyId).toBe(GOLDEN.keyId));
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        /^The import stopped before it finished\. An unexpected error stopped it\. The rows already imported are kept\. Import the same file again to add the rest\.$/,
      ),
    );
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.getByRole('alert').closest('.rumo-toasts')).toBeNull();
    expect(screen.queryByText(/raw words of a bug/)).toBeNull();
  });

  it('[web-362] a key that cannot be stored on this device after an import says so on the import screen, and the button works again', async () => {
    const NOT_STORED = /^The key was not stored on this device\. An unexpected error stopped it\.$/;
    const failNextWrite = () =>
      vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(() => {
        throw new DOMException('the quota is exceeded', 'QuotaExceededError');
      });
    const sentenceStays = async () => {
      const notice = await screen.findByRole('alert');
      expect(notice).toHaveTextContent(NOT_STORED);
      expect(notice.closest('.rumo-toasts')).toBeNull();
      expect(screen.getAllByRole('alert')).toHaveLength(1);
      expect(screen.queryByText(/quota/)).toBeNull();
    };
    const stoppedBoard = () => {
      const board = new KeyBoard({ setup: null });
      board.chosenImportFailures.set('task', { status: 500, code: 'internal' });
      return {
        board,
        text: exportText(GOLDEN.owner, true, [
          taskRecord('task-a', { epicId: null }, GOLDEN.owner),
        ]),
      };
    };
    const spies: { mockRestore(): void }[] = [];
    try {
      const skipping = new KeyBoard({ setup: null });
      skipping.skipping.add('project');
      const first = open(skipping);
      await chooseExport(first.user, exportText());
      const done = await screen.findByRole('button', { name: 'Done' });
      spies.push(failNextWrite());
      await first.user.click(done);
      await sentenceStays();
      await waitFor(() => expect(done).toBeEnabled());
      await first.user.click(done);
      expect(await screen.findByRole('heading', { name: 'Board' })).toBeInTheDocument();
      first.unmount();
      await serverNamespace(HOME.id).secrets.clear();

      const { board, text } = stoppedBoard();
      const second = open(board);
      await chooseExport(second.user, text);
      const openBoard = await screen.findByRole('button', { name: 'Open the board' });
      spies.push(failNextWrite());
      await second.user.click(openBoard);
      await sentenceStays();
      await waitFor(() => expect(openBoard).toBeEnabled());
      await second.user.click(openBoard);
      expect(await screen.findByRole('heading', { name: 'Board' })).toBeInTheDocument();
      second.unmount();
      await serverNamespace(HOME.id).secrets.clear();

      const whole = new KeyBoard({ setup: null });
      const third = open(whole);
      spies.push(failNextWrite());
      await chooseExport(third.user, exportText());
      await sentenceStays();
      expect(screen.queryByText(/The import stopped before it finished/)).toBeNull();
      const lastBoardButton = screen.getByRole('button', { name: 'Open the board' });
      await waitFor(() => expect(lastBoardButton).toHaveFocus());
      await third.user.click(lastBoardButton);
      expect(await screen.findByRole('heading', { name: 'Board' })).toBeInTheDocument();
    } finally {
      spies.forEach((spy) => spy.mockRestore());
    }
  });

  it('[web-023] a wrong passphrase for the export sets nothing up', async () => {
    const board = new KeyBoard({ setup: null });
    const { user } = open(board);
    await chooseExport(user, exportText(), 'not the export passphrase');
    expect(await screen.findByRole('alert')).toHaveTextContent(/^Wrong passphrase\.$/);
    expect(board.setup).toBeNull();
    expect(board.imported).toEqual([]);
    await waitFor(() => expect(screen.getByLabelText('Passphrase of the export')).toHaveFocus());
  });

  it('[web-023] a file that is not an export focuses the file field', async () => {
    const board = new KeyBoard({ setup: null });
    const { user } = open(board);
    await chooseExport(user, 'not an export');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This file is not an account export.',
    );
    await waitFor(() => expect(screen.getByLabelText('Account export file')).toHaveFocus());
  });

  it('[web-023] a file that cannot be read asks for it again, sets nothing up and focuses the file field', async () => {
    const board = new KeyBoard({ setup: null });
    const { user } = open(board);
    const unreadable = new File([''], 'account.ndjson');
    unreadable.text = () => Promise.reject(new DOMException('gone', 'NotReadableError'));
    await chooseExport(user, unreadable);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This file could not be read. Choose it again.',
    );
    expect(board.setup).toBeNull();
    expect(board.imported).toEqual([]);
    await waitFor(() => expect(screen.getByLabelText('Account export file')).toHaveFocus());
  });

  it('[web-023] a lost connection before the key is stored says nothing was imported', async () => {
    const board = new KeyBoard({ setup: null });
    board.failingSetup = 'connection-lost';
    const { user } = open(board);
    await chooseExport(user, exportText());
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The import could not start. The connection to the server was lost. Nothing was imported. Import the file again.',
    );
    expect(board.setup).toBeNull();
    expect(board.imported).toEqual([]);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Import' })).toHaveFocus());
  });

  it('[web-023] an export holding epics is refused before the key is stored on a server without them', async () => {
    const board = new KeyBoard({ setup: null });
    const { user } = open(board);
    await chooseExport(user, exportText(GOLDEN.owner, true, ['epic']));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This file holds epics, which this server does not offer. Update the server, then import the file again.',
    );
    expect(board.setup).toBeNull();
    expect(board.imported).toEqual([]);
    expect(board.calls.some((call) => call.path.endsWith('/keys/setup'))).toBe(false);
  });

  it('[web-023] an export whose task holds proposal seen state is refused before the key is stored on a server without it', async () => {
    const board = new KeyBoard({ setup: null });
    const { user } = open(board);
    await chooseExport(
      user,
      exportText(GOLDEN.owner, true, [
        taskRecord(
          'task-a',
          {
            epicId: null,
            proposalSeenAt: '2026-11-25T11:00:00.000Z',
          },
          GOLDEN.owner,
        ),
      ]),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This file holds proposal seen state, which this server does not offer. Update the server, then import the file again.',
    );
    expect(board.setup).toBeNull();
    expect(board.imported).toEqual([]);
    expect(board.calls.some((call) => call.path.endsWith('/keys/setup'))).toBe(false);
  });

  it('[web-023] an export of another account is refused', async () => {
    const board = new KeyBoard({ setup: null });
    const { user } = open(board);
    await chooseExport(user, exportText('somebody-else'));
    expect(await screen.findByRole('alert')).toHaveTextContent(/does not belong to/i);
    expect(board.setup).toBeNull();
  });

  it('[web-023] a file that is not an export is refused', async () => {
    const board = new KeyBoard({ setup: null });
    const { user } = open(board);
    await chooseExport(user, 'this is not an export');
    expect(await screen.findByRole('alert')).toHaveTextContent(/not an account export/i);
    expect(board.setup).toBeNull();
  });

  it('[web-023] an export with no key is refused', async () => {
    const board = new KeyBoard({ setup: null });
    const { user } = open(board);
    await chooseExport(user, exportText(GOLDEN.owner, false));
    expect(await screen.findByRole('alert')).toHaveTextContent(/no encryption key/i);
    expect(board.setup).toBeNull();
  });
});

describe('the gate card', () => {
  it('[web-171] a wrong passphrase marks its field, and the send keys unlock', async () => {
    const { user } = open(new KeyBoard());
    const field = await screen.findByLabelText('Passphrase');
    await user.type(field, 'not the right one');
    fireEvent.keyDown(field, { key: 'Enter', ctrlKey: true });
    await screen.findByRole('alert');
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(field).toHaveAccessibleDescription('Wrong passphrase.');

    await user.clear(field);
    await user.type(field, GOLDEN.passphrase);
    fireEvent.keyDown(field, { key: 'Enter', ctrlKey: true });
    expect(await screen.findByRole('heading', { name: 'Board' })).toBeInTheDocument();
  });

  it('[web-171] a passphrase that is not repeated marks the second field, a short one the first', async () => {
    const { user } = open(new KeyBoard({ setup: null }));
    const first = await screen.findByLabelText('Passphrase');
    const second = screen.getByLabelText('Confirm passphrase');
    await user.click(screen.getByRole('checkbox', { name: /first time/i }));
    await user.type(first, 'short');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(second).toHaveAttribute('aria-invalid', 'true');
    expect(first).not.toHaveAttribute('aria-invalid', 'true');

    await user.type(second, 'short');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(first).toHaveAttribute('aria-invalid', 'true');
    expect(second).not.toHaveAttribute('aria-invalid', 'true');
  });

  it('[web-171] the send keys do nothing while the main button waits', async () => {
    const board = new KeyBoard({ setup: null });
    const { user } = open(board);
    const second = await screen.findByLabelText('Confirm passphrase');
    await user.type(screen.getByLabelText('Passphrase'), 'first passphrase here');
    await user.type(second, 'first passphrase here');
    fireEvent.keyDown(second, { key: 'Enter', ctrlKey: true });
    expect(screen.getByRole('heading', { name: 'Set up encryption' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Your recovery key' })).not.toBeInTheDocument();
  });

  it('[web-171] unlock offers Sign out only where somebody is signed in', async () => {
    const signedIn = open(new KeyBoard(), {
      check: checkReturning({ state: 'up', server: serverVersion({ session: 'valid' }) }),
    });
    expect(await screen.findByRole('button', { name: 'Sign out' })).toBeInTheDocument();
    signedIn.unmount();

    open(new KeyBoard());
    await screen.findByLabelText('Passphrase');
    expect(screen.queryByRole('button', { name: 'Sign out' })).not.toBeInTheDocument();
  });
});

describe('the gate buttons', () => {
  const expectIcons = (names: readonly string[]) => {
    for (const name of names) {
      const icon = screen.getByRole('button', { name }).querySelector('svg');
      expect(icon, name).not.toBeNull();
      expect(icon, name).toHaveAttribute('aria-hidden', 'true');
    }
  };

  const expectNoIcons = (names: readonly string[]) => {
    for (const name of names) {
      expect(screen.getByRole('button', { name }).querySelector('svg'), name).toBeNull();
    }
  };

  it('[web-171] Enter your passphrase: Unlock holds an icon and Use a recovery key instead is a link', async () => {
    open(new KeyBoard());
    await screen.findByLabelText('Passphrase');
    expectIcons(['Unlock']);
    expectNoIcons(['Use a recovery key instead']);
  });

  it('[web-171] Use your recovery key: Back holds an icon and Set passphrase and open does not', async () => {
    const { user } = open(new KeyBoard());
    await user.click(await screen.findByRole('button', { name: /recovery key instead/i }));
    expectIcons(['Back']);
    expectNoIcons(['Set passphrase and open']);
    expect(screen.getByLabelText('New passphrase')).toHaveAccessibleDescription(
      'At least 14 characters.',
    );
  });

  it('[web-171] Set up encryption: Continue has no icon and says why it waits', async () => {
    const { user } = open(new KeyBoard({ setup: null }));
    await screen.findByRole('heading', { name: 'Set up encryption' });
    expectNoIcons(['Continue', 'Import an account export instead']);
    const proceed = screen.getByRole('button', { name: 'Continue' });
    expect(proceed).toHaveAccessibleDescription(/^Tick the box first:/);
    await user.click(screen.getByRole('checkbox', { name: /first time/i }));
    expect(proceed).toBeEnabled();
    expect(screen.queryByText(/^Tick the box first:/)).not.toBeInTheDocument();
  });

  it('[web-171] Your recovery key: Copy key holds an icon and Done says why it waits', async () => {
    const { user } = open(new KeyBoard({ setup: null }));
    await user.type(await screen.findByLabelText('Passphrase'), 'first passphrase here');
    await user.type(screen.getByLabelText('Confirm passphrase'), 'first passphrase here');
    await user.click(screen.getByRole('checkbox', { name: /first time/i }));
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByRole('heading', { name: 'Your recovery key' });
    expectIcons(['Copy key']);
    expectNoIcons(['Done']);
    expect(screen.getByRole('button', { name: 'Done' })).toHaveAccessibleDescription(
      'Confirm that you stored the recovery key.',
    );
  });

  it('[web-171] Import an account export: Import and Back hold an icon', async () => {
    const { user } = open(new KeyBoard({ setup: null }));
    await user.click(await screen.findByRole('button', { name: /import an account export/i }));
    await screen.findByLabelText('Account export file');
    expectIcons(['Import', 'Back']);
  });

  it('[web-171] the load error: Try again holds an icon', async () => {
    open(new KeyBoard(), {
      inspectKeys: async () => {
        throw new Error('The key could not be checked.');
      },
    });
    await screen.findByText(/^The encryption key could not be checked\./);
    expectIcons(['Try again']);
  });

  it('[web-171] Forget key is a filled danger button with its icon and says why it waits', async () => {
    await writeStoredKeys(HOME.id, await deriveKeys(generateDataKey(), GOLDEN.owner));
    open(new KeyBoard());
    const forget = await screen.findByRole('button', { name: 'Forget key' });
    expect(forget).not.toHaveAttribute('data-variant', 'subtle');
    expect(forget).toHaveAccessibleDescription('Type FORGET to confirm.');
    expect(forget.getAttribute('style')).toContain('--rumo-danger');
    expectIcons(['Forget key']);
  });
});
