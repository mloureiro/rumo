import { describe, expect, it } from 'vitest';
import { describeSetup } from '../frontend/setup-view.js';

interface Item {
  id: string;
  label: string;
  rank: string;
  copies?: string;
}
interface Detail {
  kind: string;
  confirm?: Item;
  actions?: Item[];
}
interface Row {
  id: string;
  state: string;
  word: string;
  description: string;
  actions: Item[];
  detail: Detail | null;
  actionsBelow?: boolean;
}
interface Model {
  lead: { before: string; address: string; after: string };
  required: { label: string };
  requiredRows: Row[];
  optionalRows: Row[];
  active: string | null;
}

const build = (status: object, ui?: object): Model => describeSetup(status, ui) as unknown as Model;

const FIRST_RUN = {
  remote: false,
  publicUrl: null,
  signIn: 'no-login',
  firstPasskeyOpen: false,
  firstPasskeyAdded: false,
  workerConnected: false,
  userName: 'owner',
  port: 4785,
  settingsFile: '/settings.json',
};
const URL = 'https://board.tail1234.ts.net';
const REMOTE_ON = { ...FIRST_RUN, remote: true, publicUrl: URL, signIn: 'passkeys' };

const row = (model: Model, id: string) =>
  [...model.requiredRows, ...model.optionalRows].find((candidate) => candidate.id === id)!;

const filled = (model: Model): string[] =>
  [...model.requiredRows, ...model.optionalRows].flatMap((candidate) => {
    const detail = candidate.detail;
    const inDetail = [detail?.confirm, ...(detail?.actions ?? [])].filter(
      (item): item is Item => item !== undefined,
    );
    return [...candidate.actions, ...inDetail]
      .filter((item) => item.rank === 'primary')
      .map((item) => item.id);
  });

describe('[server-app-093] Set up rows', () => {
  it('opens a first run with the worker To do and the only filled button on it', () => {
    const model = build(FIRST_RUN);
    expect(model.lead).toEqual({
      before: 'The board is running on this Mac at ',
      address: 'http://127.0.0.1:4785',
      after: '. Connect a worker so tasks can run. Everything else is optional.',
    });
    expect(model.required.label).toBe('0 of 1 done');
    expect(row(model, 'worker')).toMatchObject({ state: 'todo', word: 'To do' });
    expect(row(model, 'remote')).toMatchObject({ state: 'off', word: 'Off' });
    expect(row(model, 'passkey')).toMatchObject({
      state: 'unavailable',
      word: 'Not available yet',
    });
    expect(row(model, 'phone')).toMatchObject({ state: 'unavailable', word: 'Not available yet' });
    expect(model.active).toBe('worker');
    expect(filled(model)).toEqual(['connect-worker']);
  });

  it('puts Open board before Connect worker so the filled button is last', () => {
    expect(row(build(FIRST_RUN), 'worker').actions.map((item) => item.id)).toEqual([
      'open-board',
      'connect-worker',
    ]);
  });

  it('counts the worker as the one required step and fills no button once it is done', () => {
    const model = build({ ...FIRST_RUN, workerConnected: true });
    expect(model.required.label).toBe('1 of 1 done');
    expect(row(model, 'worker')).toMatchObject({
      state: 'done',
      word: 'Done',
      description: 'A worker is connected.',
    });
    expect(model.active).toBeNull();
    expect(filled(model)).toEqual([]);
  });

  it('moves the filled button into the remote detail while it is open', () => {
    const model = build({ ...FIRST_RUN, workerConnected: true }, { remoteOpen: true, token: null });
    const remote = row(model, 'remote');
    expect(remote.actions.map((item) => item.id)).toEqual(['remote-toggle']);
    expect(remote.actions[0]).toMatchObject({ label: 'Hide', rank: 'quiet' });
    expect(model.active).toBe('remote');
    expect(filled(model)).toEqual(['remote-confirm']);
  });

  it('leaves the remote confirm secondary while the worker step is still To do', () => {
    const model = build(FIRST_RUN, { remoteOpen: true, token: null });
    expect(filled(model)).toEqual(['connect-worker']);
  });

  it('shows remote access On with Turn off first as a danger button and Change address last', () => {
    const model = build({ ...REMOTE_ON, workerConnected: true });
    const remote = row(model, 'remote');
    expect(model.lead).toEqual({
      before: 'The board is reachable at ',
      address: URL,
      after: ". Every browser signs in with a passkey, this Mac's too.",
    });
    expect(remote).toMatchObject({ state: 'done', word: 'On', description: `On at ${URL}` });
    expect(remote.actions.map((item) => [item.label, item.rank])).toEqual([
      ['Turn off', 'danger'],
      ['Change address', 'secondary'],
    ]);
  });

  it('makes First passkey To do and active once remote access is on', () => {
    const model = build({ ...REMOTE_ON, workerConnected: true });
    expect(row(model, 'passkey')).toMatchObject({ state: 'todo', word: 'To do' });
    expect(model.active).toBe('passkey');
    expect(filled(model)).toEqual(['passkey-create']);
  });

  it('opens the token detail with its own actions and fills I added my passkey', () => {
    const token = {
      userName: 'owner',
      token: 'rfp_x',
      signUpUrl: `${URL}/`,
      browserFailure: null,
    };
    const model = build(
      { ...REMOTE_ON, workerConnected: true, firstPasskeyOpen: true },
      {
        token,
      },
    );
    const passkey = row(model, 'passkey');
    expect(passkey.description).toBe(
      'A browser opened the sign-up page. Sign up with this name and token, then create the passkey.',
    );
    expect(passkey.detail).toMatchObject({ kind: 'token', token: 'rfp_x', userName: 'owner' });
    expect(filled(model)).toEqual(['passkey-done']);
  });

  it('replaces the first sentence when the browser did not open', () => {
    const model = build(
      { ...REMOTE_ON, firstPasskeyOpen: true },
      {
        token: {
          userName: 'owner',
          token: 't',
          signUpUrl: `${URL}/`,
          browserFailure: 'no browser',
        },
      },
    );
    expect(row(model, 'passkey').description).toBe(
      'The browser did not open: no browser. Use the address below.',
    );
  });

  it('offers the open token again after the window was reopened without showing the secret', () => {
    const model = build({ ...REMOTE_ON, firstPasskeyOpen: true });
    const passkey = row(model, 'passkey');
    expect(passkey.detail).toBeNull();
    expect(passkey.actions.map((item) => item.id)).toEqual(['passkey-new', 'passkey-done']);
    expect(passkey.actionsBelow).toBe(true);
  });

  it('marks First passkey Done and makes Phone available with a Copy of the address', () => {
    const model = build({ ...REMOTE_ON, workerConnected: true, firstPasskeyAdded: true });
    expect(row(model, 'passkey')).toMatchObject({
      state: 'done',
      word: 'Done',
      description: 'Added. Add more from the board: Settings, Account, Passkeys.',
      actions: [],
    });
    const phone = row(model, 'phone');
    expect(phone.description).toBe(
      `On the phone, add ${URL}, choose Sign in with your browser, and approve the code it shows from a signed-in browser.`,
    );
    expect(phone.actions).toMatchObject([{ id: 'copy-phone', copies: URL }]);
    expect(filled(model)).toEqual([]);
  });

  it('keeps Phone unavailable until the passkey is added', () => {
    expect(row(build(REMOTE_ON), 'phone')).toMatchObject({
      state: 'unavailable',
      description: 'Needs your first passkey.',
    });
  });
});
