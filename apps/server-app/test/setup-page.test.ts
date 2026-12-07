// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const frontend = join(dirname(fileURLToPath(import.meta.url)), '..', 'frontend');
const BOARD = 'https://board.tail1234.ts.net';

interface Status {
  remote: boolean;
  publicUrl: string | null;
  signIn: string;
  firstPasskeyOpen: boolean;
  firstPasskeyAdded: boolean;
  workerConnected: boolean;
  workerFailure?: string | null;
  userName: string;
  port: number;
  settingsFile: string;
}

type Invoke = (command: string, args: { publicUrl?: string | null }) => Promise<unknown>;

const FIRST_RUN: Status = {
  remote: false,
  publicUrl: null,
  signIn: 'no-login',
  firstPasskeyOpen: false,
  firstPasskeyAdded: false,
  workerConnected: true,
  userName: 'owner',
  port: 4785,
  settingsFile: '/s.json',
};
const REMOTE_ON: Status = { ...FIRST_RUN, remote: true, publicUrl: BOARD, signIn: 'passkeys' };

const registered: [string, EventListener][] = [];
let invoke: Invoke;

function mount(status: Status): void {
  const page = new DOMParser().parseFromString(
    readFileSync(join(frontend, 'setup.html'), 'utf8'),
    'text/html',
  );
  page.querySelectorAll('script').forEach((script) => script.remove());
  document.body.innerHTML = page.body.innerHTML;
  const state = structuredClone(status);
  invoke = async (command, args) => {
    switch (command) {
      case 'setup_remote':
        state.remote = args.publicUrl !== null;
        state.publicUrl = args.publicUrl ?? null;
        return { status: state, restart: { ok: true } };
      case 'setup_first_passkey':
        state.firstPasskeyOpen = true;
        return {
          status: state,
          signUpUrl: `${BOARD}/`,
          userName: 'owner',
          token: 'rfp_TOKEN',
          browserFailure: null,
        };
      case 'setup_first_passkey_done':
        state.firstPasskeyAdded = true;
        return { status: state };
      default:
        return { status: state };
    }
  };
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: async () => undefined },
    configurable: true,
  });
  Object.assign(window, {
    __TAURI_INTERNALS__: { invoke: (...args: Parameters<Invoke>) => invoke(...args) },
  });
}

const settle = () => vi.advanceTimersByTimeAsync(0);
const key = (id: string) => document.querySelector<HTMLButtonElement>(`button[data-key="${id}"]`);
const field = () => document.querySelector<HTMLInputElement>('#public-url') as HTMLInputElement;

async function open(status: Status): Promise<void> {
  mount(status);
  vi.resetModules();
  await import('../frontend/setup.js');
  await settle();
}

function type(input: HTMLInputElement, value: string, caret = value.length): void {
  input.value = value;
  input.setSelectionRange(caret, caret);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

beforeEach(() => {
  vi.useFakeTimers();
  const add = document.addEventListener.bind(document);
  vi.spyOn(document, 'addEventListener').mockImplementation(((
    name: string,
    listener: EventListener,
  ) => {
    registered.push([name, listener]);
    add(name, listener);
  }) as typeof document.addEventListener);
});

afterEach(() => {
  vi.restoreAllMocks();
  for (const [name, listener] of registered.splice(0)) document.removeEventListener(name, listener);
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe('[server-app-093] Set up page focus', () => {
  it('keeps focus, value and caret in the address field when its error clears on a keystroke', async () => {
    await open(FIRST_RUN);
    key('remote-toggle')?.click();
    key('remote-confirm')?.click();
    expect(document.querySelector('#url-error')).not.toBeNull();

    field().focus();
    type(field(), 'ab', 1);

    expect(document.querySelector('#url-error')).toBeNull();
    expect(document.activeElement).toBe(field());
    expect(field().value).toBe('ab');
    expect(field().selectionStart).toBe(1);
  });

  it('keeps focus and every keystroke in the address field when the Copied label resets', async () => {
    await open(FIRST_RUN);
    key('remote-toggle')?.click();
    key('copy-tailscale')?.click();
    await settle();
    expect(key('copy-tailscale')?.textContent).toContain('Copied');

    field().focus();
    type(field(), 'https://bo');
    await vi.advanceTimersByTimeAsync(2000);

    expect(key('copy-tailscale')?.textContent).not.toContain('Copied');
    expect(document.activeElement).toBe(field());
    type(field(), `${field().value}ard`);
    expect(field().value).toBe('https://board');
  });

  it('moves focus within the row after the pressed button disappears', async () => {
    await open(REMOTE_ON);

    key('passkey-create')?.focus();
    key('passkey-create')?.click();
    await settle();
    expect(document.activeElement).toBe(key('copy-name'));
    expect(document.activeElement).not.toBe(key('passkey-new'));

    key('passkey-done')?.focus();
    key('passkey-done')?.click();
    await settle();
    const heading = document.querySelector('.step[data-row="passkey"] .name');
    expect(document.activeElement).toBe(heading);
    expect(heading?.getAttribute('tabindex')).toBe('-1');
  });

  it('lands on Change address, not the destructive Turn off, after Turn on remote access', async () => {
    await open(FIRST_RUN);
    key('remote-toggle')?.click();
    type(field(), 'https://board.example.net');
    key('remote-confirm')?.focus();
    key('remote-confirm')?.click();
    await settle();

    expect(key('remote-off')).not.toBeNull();
    expect(document.activeElement).toBe(key('remote-toggle'));
    expect(key('remote-toggle')?.textContent).toContain('Change address');
  });

  it('does not steal focus when the press was not on the keyboard focus', async () => {
    await open(REMOTE_ON);
    key('passkey-create')?.click();
    await settle();
    expect(document.activeElement).toBe(document.body);
  });
});

describe('[server-app-093] Set up page markup', () => {
  it('marks only the pressed button busy while its command runs', async () => {
    await open(REMOTE_ON);
    const real = invoke;
    let release: () => void = () => undefined;
    invoke = (command, args) =>
      command === 'setup_first_passkey'
        ? new Promise((resolve) => {
            release = () => resolve(real(command, args));
          })
        : real(command, args);
    key('passkey-create')?.click();

    expect(key('passkey-create')?.disabled).toBe(true);
    expect(key('passkey-create')?.getAttribute('aria-busy')).toBe('true');
    expect(document.querySelectorAll('[aria-busy="true"]')).toHaveLength(1);
    release();
    await settle();
  });

  it('writes the address in the lead as a monospace span', async () => {
    await open(FIRST_RUN);
    const lead = document.querySelector('#lead');
    expect(lead?.querySelector('.mono')?.textContent).toBe('http://127.0.0.1:4785');
    expect(lead?.textContent).toMatch(/^The board is running on this Mac at http/);
  });

  it('puts the actions of a reopened open token under the description', async () => {
    await open({ ...REMOTE_ON, firstPasskeyOpen: true });
    const row = document.querySelector('.step[data-row="passkey"]');
    expect(row?.querySelector(':scope > .act')).toBeNull();
    const actions = [...(row?.querySelectorAll(':scope > .row-actions button') ?? [])];
    expect(actions.map((node) => (node as HTMLElement).dataset.key)).toEqual([
      'passkey-new',
      'passkey-done',
    ]);
  });
});

describe('[server-app-097] Set up page worker failure', () => {
  it('flips the worker row between Failed and Done and keeps focus on Connect worker…', async () => {
    const failing: Status = { ...FIRST_RUN, workerConnected: false, workerFailure: 'Refused — x' };
    await open(failing);
    const row = () => document.querySelector('.step[data-row="worker"]');
    expect(row()?.querySelector('.state')?.textContent).toBe('Failed');
    expect(row()?.querySelector('.desc')?.textContent).toBe('Refused — x.');
    expect(row()?.querySelector('p.help')?.textContent).toContain('Worker in the menu-bar menu');
    expect(row()?.querySelector('i.ph-x-circle')).not.toBeNull();

    key('connect-worker')?.focus();
    invoke = async () => ({ status: { ...FIRST_RUN, workerFailure: null } });
    await vi.advanceTimersByTimeAsync(3000);

    expect(row()?.querySelector('.state')?.textContent).toBe('Done');
    expect(row()?.querySelector('p.help')).toBeNull();
    expect(document.activeElement).toBe(key('connect-worker'));
  });
});

describe('[server-app-098] Set up page first read', () => {
  const groupsHidden = () =>
    [...document.querySelectorAll<HTMLElement>('#lead, .group')].map((node) => node.hidden);

  it('shows no steps until the first read, then the steps without a banner', async () => {
    mount(FIRST_RUN);
    let answer: (view: unknown) => void = () => undefined;
    const waiting = new Promise((resolve) => {
      answer = resolve;
    });
    Object.assign(window, { __TAURI_INTERNALS__: { invoke: () => waiting } });
    vi.resetModules();
    await import('../frontend/setup.js');
    await settle();
    expect(groupsHidden()).toEqual([true, true, true]);

    answer({ status: FIRST_RUN });
    await settle();
    expect(groupsHidden()).toEqual([false, false, false]);
    expect(document.querySelector<HTMLElement>('#banner')?.hidden).toBe(true);
  });

  it('keeps the steps hidden and says why while the first read fails, then lifts the banner', async () => {
    mount(FIRST_RUN);
    let fail = true;
    Object.assign(window, {
      __TAURI_INTERNALS__: {
        invoke: () =>
          fail ? Promise.reject('connection refused') : Promise.resolve({ status: FIRST_RUN }),
      },
    });
    vi.resetModules();
    await import('../frontend/setup.js');
    await settle();
    const banner = document.querySelector<HTMLElement>('#banner');
    expect(groupsHidden()).toEqual([true, true, true]);
    expect(banner?.hidden).toBe(false);
    expect(banner?.textContent).toBe(
      'Could not read the server state. Connection refused. Trying again every 3 seconds.',
    );

    fail = false;
    await vi.advanceTimersByTimeAsync(3000);
    expect(groupsHidden()).toEqual([false, false, false]);
    expect(banner?.hidden).toBe(true);
  });
});

describe('[server-app-099] Set up page remote controls', () => {
  it('holds both toggle labels, the reserved one hidden from assistive technology', async () => {
    await open(FIRST_RUN);
    const toggle = key('remote-toggle');
    expect(toggle?.querySelector('.swap-shown')?.textContent).toBe('Set up remote access');
    const reserved = toggle?.querySelector('.swap-alt');
    expect(reserved?.textContent).toBe('Hide');
    expect(reserved?.getAttribute('aria-hidden')).toBe('true');

    toggle?.click();
    expect(key('remote-toggle')?.querySelector('.swap-shown')?.textContent).toBe('Hide');
    expect(key('remote-toggle')?.querySelector('.swap-alt')?.textContent).toBe(
      'Set up remote access',
    );
  });

  const enter = () =>
    field().dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
    );

  it('turns remote access on with the trimmed address when Enter is pressed in the field', async () => {
    await open(FIRST_RUN);
    const calls: unknown[] = [];
    const real = invoke;
    invoke = (command, args) => {
      if (command === 'setup_remote') calls.push(args);
      return real(command, args);
    };
    key('remote-toggle')?.click();
    type(field(), `  ${BOARD}  `);
    enter();
    await settle();

    expect(calls).toEqual([{ publicUrl: BOARD }]);
    expect(key('remote-off')).not.toBeNull();
  });

  it('returns focus to the remote toggle when Enter saves the address', async () => {
    await open(FIRST_RUN);
    key('remote-toggle')?.click();
    type(field(), BOARD);
    field().focus();
    enter();
    await settle();

    expect(document.activeElement).toBe(key('remote-toggle'));
  });

  it('shows the https message without a call when Enter is pressed on a bad address', async () => {
    await open(FIRST_RUN);
    const calls: string[] = [];
    const real = invoke;
    invoke = (command, args) => {
      calls.push(command);
      return real(command, args);
    };
    key('remote-toggle')?.click();
    type(field(), 'board.example.net');
    field()?.focus();
    enter();
    await settle();

    expect(document.querySelector('#url-error')?.textContent).toContain('starting with https://');
    expect(calls).not.toContain('setup_remote');
    expect(document.activeElement).toBe(field());
  });
});

describe('[server-app-098] Set up page state polling', () => {
  it('shows a failed state read in the banner and clears it on the next good read', async () => {
    await open(REMOTE_ON);
    const real = invoke;
    invoke = () => Promise.reject('connection refused');
    await vi.advanceTimersByTimeAsync(3000);

    const banner = document.querySelector<HTMLElement>('#banner');
    expect(banner?.hidden).toBe(false);
    expect(banner?.textContent).toContain(
      'Could not read the server state. Connection refused. Trying again every 3 seconds.',
    );
    expect(document.querySelector('.step[data-row="remote"]')).not.toBeNull();
    invoke = real;
    await vi.advanceTimersByTimeAsync(3000);

    expect(banner?.hidden).toBe(true);
    expect(banner?.textContent).toBe('');
  });

  it('does not add a full stop after a banner reason that ends in a question mark', async () => {
    await open(REMOTE_ON);
    invoke = () => Promise.reject('Is the server up?');
    await vi.advanceTimersByTimeAsync(3000);

    expect(document.querySelector('#banner')?.textContent).toBe(
      'Could not read the server state. Is the server up? Trying again every 3 seconds.',
    );
  });
});

const COPY_FAILED = 'Could not copy. Select the text and press ⌘C.';
const keydown = (target: EventTarget, name: string, init: KeyboardEventInit = {}) =>
  target.dispatchEvent(
    new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...init }),
  );
const message = (row: string) =>
  document.querySelector(`.step[data-row="${row}"] .message`)?.textContent;

describe('[server-app-104] Set up page messages and Copy', () => {
  it('shows a refused Copy as a sentence without the exception name', async () => {
    await open(FIRST_RUN);
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async () => {
          throw Object.assign(new Error('Write permission denied.'), { name: 'NotAllowedError' });
        },
      },
      configurable: true,
    });
    key('remote-toggle')?.click();
    key('copy-tailscale')?.click();
    await settle();

    expect(message('remote')).toBe(COPY_FAILED);
  });

  it('writes the restart reason as a sentence with one full stop', async () => {
    await open(FIRST_RUN);
    const real = invoke;
    invoke = async (command, args) => {
      const view = (await real(command, args)) as object;
      return command === 'setup_remote'
        ? { ...view, restart: { ok: false, message: 'the API is busy.' } }
        : view;
    };
    key('remote-toggle')?.click();
    type(field(), BOARD);
    key('remote-confirm')?.click();
    await settle();

    expect(document.querySelector('#banner')?.textContent).toBe(
      'Remote access is saved, but the server did not restart. The API is busy. Choose Maintenance, then Restart server, in the menu-bar menu, then come back here.',
    );
  });

  it('adds one full stop to a restart reason that has none', async () => {
    await open(FIRST_RUN);
    const real = invoke;
    invoke = async (command, args) => {
      const view = (await real(command, args)) as object;
      return command === 'setup_remote'
        ? { ...view, restart: { ok: false, message: 'timed out' } }
        : view;
    };
    key('remote-toggle')?.click();
    type(field(), BOARD);
    key('remote-confirm')?.click();
    await settle();

    expect(document.querySelector('#banner')?.textContent).toContain(
      'did not restart. Timed out. Choose Maintenance',
    );
  });

  it('gives every button that copies the copy class', async () => {
    await open(REMOTE_ON);
    const copiers = () => [...document.querySelectorAll<HTMLElement>('button[data-copy]')];
    key('passkey-create')?.click();
    await settle();
    key('remote-toggle')?.click();
    expect(copiers().length).toBeGreaterThan(4);
    expect(copiers().every((node) => node.classList.contains('copy'))).toBe(true);

    key('passkey-done')?.click();
    await settle();
    expect(key('copy-phone')?.classList.contains('copy')).toBe(true);
  });
});

describe('[server-app-103] Set up page keyboard and reading', () => {
  it('closes the open detail on the first Escape and the window on the second', async () => {
    await open(FIRST_RUN);
    const real = invoke;
    const commands: string[] = [];
    invoke = (command, args) => {
      commands.push(command);
      return real(command, args);
    };
    key('remote-toggle')?.click();
    field().focus();

    keydown(field(), 'Escape');
    expect(document.querySelector('#public-url')).toBeNull();
    expect(document.activeElement).toBe(key('remote-toggle'));
    expect(commands).not.toContain('close_self');

    keydown(document, 'Escape');
    expect(commands.filter((command) => command === 'close_self')).toHaveLength(1);
  });

  it('keeps the detail open and the window open on Escape while the remote command runs', async () => {
    await open(FIRST_RUN);
    const real = invoke;
    const commands: string[] = [];
    let release: () => void = () => undefined;
    invoke = (command, args) => {
      commands.push(command);
      if (command !== 'setup_remote') return real(command, args);
      return new Promise((resolve) => {
        release = () => resolve(real(command, args));
      });
    };
    key('remote-toggle')?.click();
    field().focus();
    type(field(), BOARD);
    keydown(field(), 'Enter');

    keydown(field(), 'Escape');

    expect(document.querySelector('#public-url')).not.toBeNull();
    expect(commands).not.toContain('close_self');
    release();
    await settle();
  });

  it('ignores Escape while an input method is composing', async () => {
    await open(FIRST_RUN);
    const commands: string[] = [];
    const real = invoke;
    invoke = (command, args) => {
      commands.push(command);
      return real(command, args);
    };
    key('remote-toggle')?.click();
    field().focus();

    keydown(field(), 'Escape', { isComposing: true });

    expect(document.querySelector('#public-url')).not.toBeNull();
    expect(commands).not.toContain('close_self');
  });

  it('writes a command error to the live region once and empties it when the error clears', async () => {
    await open(REMOTE_ON);
    const real = invoke;
    invoke = (command, args) =>
      command === 'setup_first_passkey'
        ? Promise.reject('token service down')
        : real(command, args);
    key('passkey-create')?.click();
    await settle();

    const live = document.querySelector('#live') as HTMLElement;
    expect(live.getAttribute('role')).toBe('alert');
    expect(live.textContent).toBe('Token service down');

    const records: MutationRecord[] = [];
    const observer = new MutationObserver((batch) => records.push(...batch));
    observer.observe(live, { childList: true, characterData: true, subtree: true });
    key('remote-toggle')?.click();
    key('copy-tailscale')?.click();
    await settle();
    await vi.advanceTimersByTimeAsync(2000);
    records.push(...observer.takeRecords());
    observer.disconnect();
    expect(records).toEqual([]);

    invoke = real;
    key('passkey-create')?.click();
    await settle();
    expect(live.textContent).toBe('');
  });

  it('announces the address error once and empties the region when it clears', async () => {
    await open(FIRST_RUN);
    const live = document.querySelector('#live') as HTMLElement;
    key('remote-toggle')?.click();
    type(field(), 'board.example.net');
    keydown(field(), 'Enter');

    expect(live.textContent).toContain('starting with https://');

    type(field(), BOARD);
    expect(live.textContent).toBe('');
  });

  it('announces a failed Copy', async () => {
    await open(FIRST_RUN);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: () => Promise.reject(new Error('denied')) },
      configurable: true,
    });
    key('remote-toggle')?.click();
    key('copy-tailscale')?.click();
    await settle();

    expect(document.querySelector('#live')?.textContent).toBe(COPY_FAILED);
  });
});
