import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { serverNamespace } from '../src/storage/index.js';
import {
  CONFIG_ALL,
  FakeBoard,
  failedWith,
  fixedRegistry,
  nativeBridge,
  otherServer,
  type ChosenFailure,
  type FakeSession,
} from './fake-board.js';
import { renderApp, testEnvironment } from './render.js';

const HOME = { id: 'srv-1', name: 'Local', url: 'http://localhost/' };
const HANDOFF = { name: 'Sign in with your browser' } as const;

const board = (session: FakeSession = 'none', config: Record<string, unknown> = CONFIG_ALL) =>
  new FakeBoard({ session, config });

class FailingBoard extends FakeBoard {
  readonly failures = new Map<string, ChosenFailure>();

  protected override answer(
    method: string,
    path: string,
    body: Record<string, unknown> | null,
  ): Response | Promise<Response> {
    const chosen = this.failures.get(path);
    return chosen === undefined ? super.answer(method, path, body) : failedWith(chosen);
  }
}

const failing = (path: string, failure: ChosenFailure, session: FakeSession = 'none') => {
  const fake = new FailingBoard({ session });
  fake.failures.set(path, failure);
  return fake;
};

const SERVER_FAILURE: ChosenFailure = { status: 500, code: 'internal' };
const REFUSED: ChosenFailure = { status: 403, code: 'forbidden' };
const MISSING: ChosenFailure = { status: 404, code: 'not-found' };
const TOO_MANY: ChosenFailure = { status: 429, code: 'too-many-requests' };
const NO_SERVER: ChosenFailure = 'connection-lost';
const NOT_OFFERED: ChosenFailure = { status: 404, code: 'not-enabled' };

const SERVER_FAILED = 'The server could not finish the request.';
const CONNECTION_LOST = 'The connection to the server was lost.';
const TOO_MANY_TEXT = 'Too many attempts were made. Wait before the next one.';

const buffer = new Uint8Array([1, 2, 3]).buffer;

const registration = () => ({
  id: 'cred-1',
  rawId: buffer,
  type: 'public-key',
  authenticatorAttachment: 'platform',
  response: { clientDataJSON: buffer, attestationObject: buffer },
  getClientExtensionResults: () => ({}),
});

const assertion = () => ({
  id: 'cred-1',
  rawId: buffer,
  type: 'public-key',
  response: {
    clientDataJSON: buffer,
    authenticatorData: buffer,
    signature: buffer,
    userHandle: null,
  },
  getClientExtensionResults: () => ({}),
});

const withPasskeys = (methods: {
  create?: () => Promise<unknown>;
  get?: () => Promise<unknown>;
}): (() => void) => {
  vi.stubGlobal('PublicKeyCredential', class {});
  Object.defineProperty(navigator, 'credentials', { configurable: true, value: methods });
  return () => void Reflect.deleteProperty(navigator, 'credentials');
};

const sentenceOf = async (): Promise<string> =>
  (await screen.findByRole('alert')).textContent ?? '';

const open = (fake: FakeBoard, options: Parameters<typeof renderApp>[0] = {}) => {
  vi.stubGlobal('fetch', fake.fetch);
  const environment = testEnvironment();
  const view = renderApp({
    check: fake.check,
    registry: fixedRegistry([HOME]),
    environment,
    ...options,
  });
  return { ...view, environment };
};

const tickPolls = async (spy: { mock: { calls: unknown[][] } }): Promise<void> => {
  const poll = spy.mock.calls.find((call: unknown[]) => call[1] === 2000)?.[0] as
    (() => void) | undefined;
  if (poll === undefined) throw new Error('no 2 s poll is running');
  await act(async () => {
    poll();
    await Promise.resolve();
  });
};

beforeEach(() => {
  vi.unstubAllGlobals();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('sign-in page', () => {
  it('[web-011] the sign-in page shows one button per offered method plus Sign in with your browser', async () => {
    open(board());
    for (const name of ['Sign in with a passkey', 'Acme SSO', 'Corporate SAML']) {
      expect(await screen.findAllByRole('button', { name })).toHaveLength(1);
    }
    expect(screen.getAllByRole('button', HANDOFF)).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Create account' })).toBeInTheDocument();
  });

  it("[web-233] the sign-up form's Create account carries a hidden leading icon and keeps its name", async () => {
    const { user } = open(board());
    await user.click(await screen.findByRole('button', { name: 'Create account' }));
    const form = await screen.findByRole('form', { name: 'Create account' });
    const create = within(form).getByRole('button', { name: 'Create account' });
    expect(create.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });

  it('[web-011] methods the server does not offer have no button', async () => {
    open(board('none', { login: true, passkeys: false, signup: false, oidc: null, saml: null }));
    expect(await screen.findByRole('button', HANDOFF)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('button', { name: /passkey/i })).toBeNull());
    expect(screen.queryByRole('button', { name: 'Create account' })).toBeNull();
    expect(screen.getAllByRole('button')).toHaveLength(
      screen.getAllByRole('button', {
        name: /sign in with your browser|account|new task|projects|servers/i,
      }).length,
    );
  });

  it('[web-012] without WebAuthn the passkey button is disabled with an explanation', async () => {
    open(board());
    const button = await screen.findByRole('button', { name: 'Sign in with a passkey' });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription(/WebAuthn/);
  });

  it('[web-012] with WebAuthn the passkey button is enabled', async () => {
    vi.stubGlobal('PublicKeyCredential', class {});
    Object.defineProperty(navigator, 'credentials', {
      configurable: true,
      value: { create: vi.fn(), get: vi.fn() },
    });
    try {
      open(board());
      expect(await screen.findByRole('button', { name: 'Sign in with a passkey' })).toBeEnabled();
    } finally {
      Reflect.deleteProperty(navigator, 'credentials');
    }
  });
});

describe('the filled method', () => {
  const filled = (): string[] =>
    screen
      .getAllByRole('button')
      .filter((button) => button.getAttribute('data-variant') === 'filled')
      .map((button) => button.textContent ?? '');

  it('[web-011] without WebAuthn the browser hand-off is the one filled button', async () => {
    open(board());
    await screen.findByRole('button', { name: 'Sign in with a passkey' });
    expect(filled()).toEqual([HANDOFF.name]);
  });

  it('[web-011] with WebAuthn the passkey button is the one filled button', async () => {
    vi.stubGlobal('PublicKeyCredential', class {});
    Object.defineProperty(navigator, 'credentials', {
      configurable: true,
      value: { create: vi.fn(), get: vi.fn() },
    });
    try {
      open(board());
      expect(await screen.findByRole('button', { name: 'Sign in with a passkey' })).toBeEnabled();
      expect(filled()).toEqual(['Sign in with a passkey']);
    } finally {
      Reflect.deleteProperty(navigator, 'credentials');
    }
  });
});

describe('Signed out and drafts', () => {
  it('[web-007] a 401 with no earlier answer shows the sign-in page without Signed out and removes that server drafts', async () => {
    localStorage.setItem('ab:srv-1:draft:new', 'unsent text');
    localStorage.setItem('ab:other:draft:new', 'unsent text');
    open(board('none'));
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(screen.queryByText(/signed out/i)).toBeNull();
    await waitFor(() => expect(localStorage.getItem('ab:srv-1:draft:new')).toBeNull());
    expect(localStorage.getItem('ab:other:draft:new')).toBe('unsent text');
  });

  it('[web-007] a session that ends after a successful answer shows Signed out until sign-in', async () => {
    const fake = board('valid');
    const spy = vi.spyOn(window, 'setInterval');
    const { user } = open(fake);
    await screen.findByRole('button', { name: 'New task' });

    fake.session = 'expired';
    await act(async () => void window.dispatchEvent(new Event('focus')));
    expect(await screen.findByRole('heading', { name: 'Signed out' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', HANDOFF));
    await screen.findByText('ABCD-2345');
    fake.approve();
    await tickPolls(spy);
    expect(await screen.findByRole('heading', { name: 'Board' })).toBeInTheDocument();
    expect(screen.queryByText(/signed out/i)).toBeNull();
  });
});

describe('hand-off in the same origin', () => {
  it('[web-016] Sign in with your browser shows a code and a link to the approval page', async () => {
    const { user } = open(board());
    await user.click(await screen.findByRole('button', HANDOFF));
    expect(await screen.findByText('ABCD-2345')).toBeInTheDocument();
    const link = new URL(
      screen.getByRole('link', { name: 'Open the approval page' }).getAttribute('href') ?? '',
    );
    expect(link.origin).toBe('http://localhost');
    expect(link.pathname).toBe('/approve');
    expect(link.searchParams.get('code')).toBe('ABCD-2345');
  });

  it('[web-016] while the code waits the other methods and Create account are gone and the link has the focus', async () => {
    const { user } = open(board());
    expect(await screen.findByRole('button', { name: 'Create account' })).toBeInTheDocument();
    await user.click(await screen.findByRole('button', HANDOFF));
    await screen.findByText('ABCD-2345');

    const region = within(screen.getByRole('region', { name: 'Sign in' }));
    expect(region.queryAllByRole('button')).toEqual([]);
    expect(screen.getByRole('link', { name: 'Open the approval page' })).toHaveFocus();
  });

  it('[web-016] the client polls every 2 s and on focus, then signs in without reload', async () => {
    const fake = board();
    const spy = vi.spyOn(window, 'setInterval');
    const { user } = open(fake);
    await user.click(await screen.findByRole('button', HANDOFF));
    await screen.findByText('ABCD-2345');
    const finishes = (): number => fake.callsTo('/api/auth/handoff/finish').length;
    expect(finishes()).toBe(0);

    await tickPolls(spy);
    expect(finishes()).toBe(1);
    await act(async () => void window.dispatchEvent(new Event('focus')));
    await waitFor(() => expect(finishes()).toBe(2));

    const body = fake.callsTo('/api/auth/handoff/finish')[0]?.body as Record<string, unknown>;
    expect(body.flow).toBe('flow-1');
    expect(body.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(body).not.toHaveProperty('tokenKind');
    expect(screen.getByText('ABCD-2345')).toBeInTheDocument();

    fake.approve();
    await tickPolls(spy);
    expect(await screen.findByRole('heading', { name: 'Board' })).toBeInTheDocument();
    expect(screen.queryByRole('button', HANDOFF)).toBeNull();
  });

  it('[web-016] a refused finish stops the polling and asks to start again', async () => {
    const fake = board();
    const spy = vi.spyOn(window, 'setInterval');
    const { user } = open(fake);
    await user.click(await screen.findByRole('button', HANDOFF));
    await screen.findByText('ABCD-2345');
    fake.nextFinishStatus = 403;
    await tickPolls(spy);
    expect(await screen.findByRole('alert')).toHaveTextContent(/expired or was refused/);
    expect(screen.queryByText('ABCD-2345')).toBeNull();
    expect(screen.getByRole('button', HANDOFF)).toBeInTheDocument();
  });

  it('[web-015] after sign-in the user lands on the page first asked for', async () => {
    const fake = board();
    const spy = vi.spyOn(window, 'setInterval');
    const { user } = open(fake, { path: '/automation' });
    await user.click(await screen.findByRole('button', HANDOFF));
    await screen.findByText('ABCD-2345');
    fake.approve();
    await tickPolls(spy);
    expect(await screen.findByRole('heading', { name: 'Automation' })).toBeInTheDocument();
  });
});

describe('hand-off for another server and the wrappers', () => {
  const crossOrigin = (fake: FakeBoard) =>
    open(fake, {
      registry: fixedRegistry([otherServer]),
      context: { pageOrigin: 'http://localhost', bridge: null },
    });

  it('[web-103] another server offers only the hand-off, which opens that server approval page', async () => {
    const fake = board();
    const { user, environment } = crossOrigin(fake);
    const handoff = await screen.findByRole('button', HANDOFF);
    expect(screen.queryByRole('button', { name: 'Acme SSO' })).toBeNull();
    expect(screen.queryByRole('button', { name: /passkey/i })).toBeNull();
    await user.click(handoff);
    await screen.findByText('ABCD-2345');
    const opened = new URL(environment.openWindow.mock.calls[0]?.[0] ?? '');
    expect(opened.origin).toBe('https://b.example');
    expect(opened.pathname).toBe('/approve');
    expect(opened.searchParams.get('code')).toBe('ABCD-2345');
    expect(screen.getByRole('link', { name: 'Open the approval page' })).toBeInTheDocument();
  });

  it('[web-103] approving there stores an abc_ token in that server namespace and signs in without reload', async () => {
    const fake = board();
    const spy = vi.spyOn(window, 'setInterval');
    const { user } = crossOrigin(fake);
    await user.click(await screen.findByRole('button', HANDOFF));
    await screen.findByText('ABCD-2345');
    fake.approve();
    await tickPolls(spy);
    expect(await screen.findByRole('heading', { name: 'Board' })).toBeInTheDocument();
    const finish = fake.callsTo('/api/auth/handoff/finish')[0];
    expect((finish?.body as Record<string, unknown>).tokenKind).toBe('client');
    expect(await serverNamespace('server-b').secrets.get('client-token')).toBe(fake.token);
    expect(screen.queryByRole('button', HANDOFF)).toBeNull();
  });

  it('[web-103] in a wrapper each method button opens the approval page through the bridge and the finish goes through the bridge', async () => {
    const fake = board();
    const bridge = nativeBridge(fake);
    const spy = vi.spyOn(window, 'setInterval');
    const { user } = open(fake, {
      registry: fixedRegistry([otherServer]),
      context: { pageOrigin: 'tauri://localhost', bridge },
    });
    for (const name of ['Sign in with a passkey', 'Acme SSO', 'Corporate SAML']) {
      expect(await screen.findByRole('button', { name })).toBeEnabled();
    }
    await user.click(screen.getByRole('button', { name: 'Acme SSO' }));
    await screen.findByText('ABCD-2345');
    expect(bridge.links).toHaveLength(1);
    expect(new URL(bridge.links[0] ?? '').origin).toBe('https://b.example');
    expect(fake.callsTo('/api/auth/oidc/start')).toHaveLength(0);

    await tickPolls(spy);
    expect(bridge.finished).toEqual([
      {
        serverId: 'server-b',
        flowId: 'flow-1',
        verifier: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
      },
    ]);
    expect(fake.callsTo('/api/auth/handoff/finish')).toHaveLength(0);

    fake.approve();
    await tickPolls(spy);
    expect(await screen.findByRole('heading', { name: 'Board' })).toBeInTheDocument();
  });
});

describe('approval page', () => {
  it('[web-017] the approval page of a signed-out user offers the methods but no nested Sign in with your browser', async () => {
    open(board(), { path: '/approve?code=ABCD-2345&flow=flow-1' });
    expect(await screen.findByRole('button', { name: 'Acme SSO' })).toBeInTheDocument();
    expect(screen.queryByRole('button', HANDOFF)).toBeNull();
    expect(screen.getByText('ABCD-2345')).toBeInTheDocument();
  });

  it('[web-232] an approval link with no code says so in a danger alert notice', async () => {
    open(board('valid'), { path: '/approve' });
    const notice = await screen.findByRole('alert');
    expect(notice).toHaveTextContent('This link has no code. Start the sign-in again.');
    expect(notice).toHaveAttribute('data-tone', 'danger');
  });

  it('[web-233] Approve carries a hidden leading icon and keeps its name', async () => {
    open(board('valid'), { path: '/approve?code=ABCD-2345&flow=flow-1' });
    const approve = await screen.findByRole('button', { name: 'Approve' });
    expect(approve.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });

  it('[web-017] a signed-in user approves the code and sees it confirmed', async () => {
    const fake = board('valid');
    const { user } = open(fake, { path: '/approve?code=ABCD-2345&flow=flow-1' });
    await user.click(await screen.findByRole('button', { name: 'Approve' }));
    expect(await screen.findByText(/Approved/)).toBeInTheDocument();
    expect(fake.callsTo('/api/auth/handoff/approve')[0]?.body).toEqual({ flow: 'flow-1' });
    expect(screen.queryByRole('button', HANDOFF)).toBeNull();
  });

  it('[web-017] a signed-in user sees the code the server holds for the flow, not the one in the link', async () => {
    open(board('valid'), { path: '/approve?code=EVIL-0000&flow=flow-1' });
    expect(await screen.findByText('ABCD-2345')).toBeInTheDocument();
    expect(screen.queryByText('EVIL-0000')).toBeNull();
  });

  it('[web-017] a link with only the code approves by that code', async () => {
    const fake = board('valid');
    const { user } = open(fake, { path: '/approve?code=ABCD-2345' });
    await user.click(await screen.findByRole('button', { name: 'Approve' }));
    await screen.findByText(/Approved/);
    expect(fake.callsTo('/api/auth/handoff/approve')[0]?.body).toEqual({ flow: 'ABCD-2345' });
  });
});

describe('sign-up', () => {
  it('[web-013] a name, the sign-up token and a passkey create the account and sign in', async () => {
    const restore = withPasskeys({ create: async () => registration() });
    try {
      const fake = board();
      const { user } = open(fake);
      await user.click(await screen.findByRole('button', { name: 'Create account' }));
      await user.type(screen.getByLabelText(/^name/i), 'newcomer');
      await user.type(screen.getByLabelText(/^token/i), 'good-token');
      await user.click(screen.getByRole('button', { name: 'Create account' }));

      expect(await screen.findByRole('heading', { name: 'Board' })).toBeInTheDocument();
      expect(fake.callsTo('/api/auth/passkey/signup-options')[0]?.body).toEqual({
        username: 'newcomer',
        signupToken: 'good-token',
      });
      expect(fake.callsTo('/api/auth/passkey/signup')[0]?.body).toMatchObject({
        flow: 'su-1',
        name: 'newcomer',
        response: { id: 'cred-1', rawId: 'AQID', type: 'public-key' },
      });
    } finally {
      restore();
    }
  });

  it('[web-343] a refused token says what the server did not accept and creates nothing', async () => {
    const create = vi.fn();
    const restore = withPasskeys({ create });
    try {
      const fake = board();
      const { user } = open(fake);
      await user.click(await screen.findByRole('button', { name: 'Create account' }));
      await user.type(screen.getByLabelText(/^name/i), 'newcomer');
      await user.type(screen.getByLabelText(/^token/i), 'wrong');
      await user.click(screen.getByRole('button', { name: 'Create account' }));
      expect(await sentenceOf()).toBe(
        'The account could not be created. The server did not accept the name, the token or the passkey.',
      );
      expect(create).not.toHaveBeenCalled();
      expect(fake.callsTo('/api/auth/passkey/signup')).toHaveLength(0);
    } finally {
      restore();
    }
  });
});

describe('redirect sign-in', () => {
  const pending = (kind: 'oidc' | 'saml', returnTo = '/automation'): void =>
    localStorage.setItem(
      'ab:device:pending-sign-in',
      JSON.stringify({ kind, serverId: 'srv-1', verifier: 'v'.repeat(43), returnTo }),
    );

  it('[web-014] the OIDC button leaves in the same tab and remembers the page and verifier', async () => {
    const fake = board();
    const { user, environment } = open(fake, { path: '/automation' });
    await user.click(await screen.findByRole('button', { name: 'Acme SSO' }));
    await waitFor(() => expect(environment.assign).toHaveBeenCalledOnce());
    expect(environment.assign).toHaveBeenCalledWith('https://idp.example/authorize?state=state-1');
    expect(environment.openWindow).not.toHaveBeenCalled();
    const challenge = (fake.callsTo('/api/auth/oidc/start')[0]?.body as { challenge: string })
      .challenge;
    expect(challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const saved = JSON.parse(localStorage.getItem('ab:device:pending-sign-in') ?? '{}') as Record<
      string,
      string
    >;
    expect(saved).toMatchObject({ kind: 'oidc', serverId: 'srv-1', returnTo: '/automation' });
    expect(saved.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('[web-014] the SAML button leaves in the same tab', async () => {
    const { user, environment } = open(board());
    await user.click(await screen.findByRole('button', { name: 'Corporate SAML' }));
    await waitFor(() =>
      expect(environment.assign).toHaveBeenCalledWith('https://idp.example/saml?RelayState=flow-9'),
    );
  });

  it('[web-014] the OIDC return page finishes the sign-in and lands on the page first asked for', async () => {
    pending('oidc');
    const fake = board();
    open(fake, { path: '/auth/callback?code=c1&state=state-1&iss=https%3A%2F%2Fidp.example' });
    expect(await screen.findByRole('heading', { name: 'Automation' })).toBeInTheDocument();
    expect(fake.callsTo('/api/auth/oidc/finish')[0]?.body).toEqual({
      code: 'c1',
      state: 'state-1',
      verifier: 'v'.repeat(43),
      iss: 'https://idp.example',
    });
    expect(localStorage.getItem('ab:device:pending-sign-in')).toBeNull();
  });

  it('[web-014] the SAML return page finishes the sign-in', async () => {
    pending('saml', '/');
    const fake = board();
    open(fake, { path: '/auth/saml?flow=f1' });
    expect(await screen.findByRole('heading', { name: 'Board' })).toBeInTheDocument();
    expect(fake.callsTo('/api/auth/saml/finish')[0]?.body).toEqual({
      flow: 'f1',
      verifier: 'v'.repeat(43),
    });
  });

  it('[web-343] an OIDC provider error shows the fixed sentence and none of the address text', async () => {
    pending('oidc', '/');
    const fake = board();
    open(fake, {
      path: '/auth/callback?error=access_denied&error_description=Call%20this%20number',
    });
    expect(await sentenceOf()).toBe('The identity provider did not sign you in.');
    expect(document.body).not.toHaveTextContent('Call this number');
    expect(screen.getByRole('button', HANDOFF)).toBeInTheDocument();
    expect(fake.callsTo('/api/auth/oidc/finish')).toHaveLength(0);
  });

  it('[web-343] a SAML provider error shows the fixed sentence and none of the address text', async () => {
    pending('saml', '/');
    open(board(), { path: '/auth/saml?error=identity%20provider%20refused' });
    expect(await sentenceOf()).toBe('The identity provider did not sign you in.');
    expect(document.body).not.toHaveTextContent('identity provider refused');
    expect(screen.getByRole('button', HANDOFF)).toBeInTheDocument();
  });

  it.each([
    ['a refusal', '/api/auth/oidc/finish', REFUSED, 'The server did not accept this sign-in.'],
    ['a server failure', '/api/auth/oidc/finish', SERVER_FAILURE, SERVER_FAILED],
    ['a lost connection', '/api/auth/oidc/finish', NO_SERVER, CONNECTION_LOST],
    ['a SAML refusal', '/api/auth/saml/finish', REFUSED, 'The server did not accept this sign-in.'],
    ['too many attempts', '/api/auth/oidc/finish', TOO_MANY, TOO_MANY_TEXT],
    ['too many SAML attempts', '/api/auth/saml/finish', TOO_MANY, TOO_MANY_TEXT],
  ] as const)(
    '[web-343] %s of the last step says it in the page sentence',
    async (_name, path, failure, reason) => {
      pending(path.includes('saml') ? 'saml' : 'oidc', '/');
      open(failing(path, failure), {
        path: path.includes('saml') ? '/auth/saml?flow=f1' : '/auth/callback?code=c1&state=state-1',
      });
      expect(await sentenceOf()).toBe(`You were not signed in. ${reason}`);
      expect(screen.getByRole('button', HANDOFF)).toBeInTheDocument();
    },
  );

  it('[web-015] a remembered page that is not a path on this client is ignored', async () => {
    pending('oidc', '//evil.example/');
    const fake = board();
    open(fake, { path: '/auth/callback?code=c1&state=state-1' });
    expect(await screen.findByRole('alert')).toHaveTextContent(/not started in this tab/);
    expect(fake.callsTo('/api/auth/oidc/finish')).toHaveLength(0);
  });

  it('[web-014] a return in a tab that did not start the sign-in is refused', async () => {
    const fake = board();
    open(fake, { path: '/auth/callback?code=c1&state=state-1' });
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText(/not started in this tab/)).toBeInTheDocument();
    expect(fake.callsTo('/api/auth/oidc/finish')).toHaveLength(0);
  });
});

describe('a sign-in method that fails', () => {
  const START = 'The sign-in could not be started.';

  it.each([
    [
      'the browser hand-off',
      HANDOFF.name,
      '/api/auth/handoff/start',
      SERVER_FAILURE,
      SERVER_FAILED,
    ],
    ['the OIDC button', 'Acme SSO', '/api/auth/oidc/start', NO_SERVER, CONNECTION_LOST],
    [
      'the SAML button',
      'Corporate SAML',
      '/api/auth/saml/start',
      NOT_OFFERED,
      'This server does not offer it.',
    ],
    ['the browser hand-off', HANDOFF.name, '/api/auth/handoff/start', TOO_MANY, TOO_MANY_TEXT],
  ] as const)(
    '[web-343] %s that cannot start says so with the server reason',
    async (_name, button, path, failure, reason) => {
      const { user } = open(failing(path, failure));
      await user.click(await screen.findByRole('button', { name: button }));
      expect(await sentenceOf()).toBe(`${START} ${reason}`);
    },
  );

  it.each([
    ['a refusal', '/api/auth/passkey/login', REFUSED, 'The server did not accept this passkey.'],
    ['a server failure', '/api/auth/passkey/login-options', SERVER_FAILURE, SERVER_FAILED],
    ['a lost connection', '/api/auth/passkey/login', NO_SERVER, CONNECTION_LOST],
    ['too many attempts', '/api/auth/passkey/login', TOO_MANY, TOO_MANY_TEXT],
  ] as const)(
    '[web-343] a passkey sign-in the server answers with %s says it',
    async (_name, path, failure, reason) => {
      const restore = withPasskeys({ create: vi.fn(), get: async () => assertion() });
      try {
        const { user } = open(failing(path, failure));
        const button = await screen.findByRole('button', { name: 'Sign in with a passkey' });
        await waitFor(() => expect(button).toBeEnabled());
        await user.click(button);
        expect(await sentenceOf()).toBe(`You were not signed in. ${reason}`);
      } finally {
        restore();
      }
    },
  );

  it.each([
    ['NotAllowedError', 'The passkey request was cancelled.'],
    ['AbortError', 'The passkey request was cancelled.'],
    ['SecurityError', 'The browser could not complete the passkey request.'],
  ])(
    '[web-344] a %s from the passkey prompt on sign-in reads as one sentence',
    async (name, sentence) => {
      const fake = board();
      const restore = withPasskeys({
        create: vi.fn(),
        get: async () => {
          throw new DOMException('the browser words', name);
        },
      });
      try {
        const { user } = open(fake);
        const button = await screen.findByRole('button', { name: 'Sign in with a passkey' });
        await waitFor(() => expect(button).toBeEnabled());
        await user.click(button);
        expect(await sentenceOf()).toBe(sentence);
        expect(fake.callsTo('/api/auth/passkey/login')).toHaveLength(0);
      } finally {
        restore();
      }
    },
  );

  it('[web-344] a TypeError from the passkey prompt on sign-in is the browser failing, not a lost connection', async () => {
    const fake = board();
    const restore = withPasskeys({
      create: vi.fn(),
      get: async () => {
        throw new TypeError('the browser words');
      },
    });
    try {
      const { user } = open(fake);
      const button = await screen.findByRole('button', { name: 'Sign in with a passkey' });
      await waitFor(() => expect(button).toBeEnabled());
      await user.click(button);
      expect(await sentenceOf()).toBe('The browser could not complete the passkey request.');
      expect(fake.callsTo('/api/auth/passkey/login')).toHaveLength(0);
    } finally {
      restore();
    }
  });
});

describe('Create account that fails', () => {
  const submitWith = async (
    fake: FakeBoard,
    create: () => Promise<unknown>,
  ): Promise<() => void> => {
    const restore = withPasskeys({ create });
    const { user } = open(fake);
    await user.click(await screen.findByRole('button', { name: 'Create account' }));
    await user.type(screen.getByLabelText(/^name/i), 'newcomer');
    await user.type(screen.getByLabelText(/^token/i), 'good-token');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    return restore;
  };

  it.each([
    [
      'a refusal',
      '/api/auth/passkey/signup',
      REFUSED,
      'The server did not accept the name, the token or the passkey.',
    ],
    ['a server failure', '/api/auth/passkey/signup', SERVER_FAILURE, SERVER_FAILED],
    ['a lost connection', '/api/auth/passkey/signup-options', NO_SERVER, CONNECTION_LOST],
    ['too many attempts', '/api/auth/passkey/signup-options', TOO_MANY, TOO_MANY_TEXT],
  ] as const)('[web-343] %s says what the server did', async (_name, path, failure, reason) => {
    const restore = await submitWith(failing(path, failure), async () => registration());
    try {
      expect(await sentenceOf()).toBe(`The account could not be created. ${reason}`);
    } finally {
      restore();
    }
  });

  it.each([
    ['NotAllowedError', 'The passkey request was cancelled.'],
    ['SecurityError', 'The browser could not complete the passkey request.'],
  ])('[web-344] a %s from the passkey prompt reads as one sentence', async (name, sentence) => {
    const fake = board();
    const restore = await submitWith(fake, async () => {
      throw new DOMException('the browser words', name);
    });
    try {
      expect(await sentenceOf()).toBe(sentence);
      expect(fake.callsTo('/api/auth/passkey/signup')).toHaveLength(0);
    } finally {
      restore();
    }
  });
});

describe('Approve sign-in that fails', () => {
  const PATH = '/approve?code=ABCD-2345&flow=flow-1';
  const UNKNOWN = 'The code is unknown or has expired.';
  const ALREADY = 'The code was already approved.';

  it.each([
    ['a server failure', SERVER_FAILURE, SERVER_FAILED],
    ['an unknown code', MISSING, UNKNOWN],
    ['a lost connection', NO_SERVER, CONNECTION_LOST],
  ] as const)(
    '[web-343] a request that cannot be loaded because of %s says it',
    async (_name, failure, reason) => {
      open(failing('/api/auth/handoff/describe', failure, 'valid'), { path: PATH });
      expect(await sentenceOf()).toBe(`The sign-in request could not be loaded. ${reason}`);
    },
  );

  it.each([
    ['a server failure', SERVER_FAILURE, SERVER_FAILED],
    ['an unknown code', MISSING, UNKNOWN],
    ['a code approved before', REFUSED, ALREADY],
    ['a lost connection', NO_SERVER, CONNECTION_LOST],
  ] as const)(
    '[web-343] an approval that fails with %s says it',
    async (_name, failure, reason) => {
      const { user } = open(failing('/api/auth/handoff/approve', failure, 'valid'), { path: PATH });
      await user.click(await screen.findByRole('button', { name: 'Approve' }));
      expect(await sentenceOf()).toBe(`The sign-in was not approved. ${reason}`);
    },
  );
});
