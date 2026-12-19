import { describe, expect, it } from 'vitest';
import { describeSetup } from '../frontend/setup-view.js';

interface Item {
  id: string;
  label: string;
  rank: string;
  copies?: string;
  alt?: string;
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
  help?: string | null;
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
    expect(filled(model)).toEqual(['open-board']);
  });

  it('puts Open board last while the worker is To do, and first once it is Done', () => {
    const ids = (status: typeof FIRST_RUN) =>
      row(build(status), 'worker').actions.map((item) => item.id);
    expect(ids(FIRST_RUN)).toEqual(['connect-worker', 'open-board']);
    expect(ids({ ...FIRST_RUN, workerConnected: true })).toEqual(['open-board', 'connect-worker']);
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
    expect(filled(model)).toEqual(['open-board']);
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

describe('[server-app-105] Set up names the board guide', () => {
  it('sends a To do worker to the board guide for the token and data key', () => {
    expect(row(build(FIRST_RUN), 'worker').description).toBe(
      'A worker runs the tasks on this Mac. Open the board and follow its set-up guide: it gives the machine token and data key to paste in Connect worker.',
    );
  });
});

describe('[server-app-097] Set up worker failure', () => {
  const failing = (failure: string | null, workerConnected = true) =>
    build({ ...FIRST_RUN, workerConnected, workerFailure: failure });

  it('reads Failed with the worker failure, a recovery line and Connect worker… filled', () => {
    const model = failing('Refused — token is for another machine');
    expect(row(model, 'worker')).toMatchObject({
      state: 'failed',
      word: 'Failed',
      description: 'Refused — token is for another machine.',
      help: expect.stringContaining('reissue it from Settings, Machines'),
    });
    expect(model.required.label).toBe('0 of 1 done');
    expect(model.active).toBe('worker');
    expect(filled(model)).toEqual(['connect-worker']);
    expect(row(model, 'worker').actions.map((item) => item.id)).toEqual([
      'open-board',
      'connect-worker',
    ]);
  });

  it('keeps a failure that already ends in a full stop as it is', () => {
    expect(row(failing('Gave up after 3 crashes.'), 'worker').description).toBe(
      'Gave up after 3 crashes.',
    );
  });

  it('fails a worker that is not connected too', () => {
    expect(row(failing('Refused — x', false), 'worker').state).toBe('failed');
  });

  it.each([null, ''])('stays Done for a connected worker with failure %j', (failure) => {
    const model = failing(failure);
    expect(row(model, 'worker')).toMatchObject({ state: 'done', help: null });
    expect(model.required.label).toBe('1 of 1 done');
  });
});

describe('[server-app-099] Set up remote access toggle', () => {
  const toggle = (status: object, ui?: object) =>
    row(build(status, ui), 'remote')
      .actions.filter((item) => item.id === 'remote-toggle')
      .map((item) => [item.label, item.alt]);

  it.each([
    ['off and closed', FIRST_RUN, undefined, ['Set up remote access', 'Hide']],
    ['off and open', FIRST_RUN, { remoteOpen: true }, ['Hide', 'Set up remote access']],
    ['on and closed', REMOTE_ON, undefined, ['Change address', 'Hide']],
    ['on and open', REMOTE_ON, { remoteOpen: true }, ['Hide', 'Change address']],
  ])(
    'pairs the visible label with the reserved one when remote is %s',
    (_name, status, ui, pair) => {
      expect(toggle(status, ui)).toEqual([pair]);
    },
  );
});
