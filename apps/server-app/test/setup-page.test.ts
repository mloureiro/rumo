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

describe('Set up page state polling', () => {
  it('shows a failed state read in the banner and clears it on the next good read', async () => {
    await open(REMOTE_ON);
    const real = invoke;
    invoke = () => Promise.reject('connection refused');
    await vi.advanceTimersByTimeAsync(3000);

    const banner = document.querySelector<HTMLElement>('#banner');
    expect(banner?.hidden).toBe(false);
    expect(banner?.textContent).toContain('Could not read the server state. Connection refused');

    invoke = real;
    await vi.advanceTimersByTimeAsync(3000);

    expect(banner?.hidden).toBe(true);
    expect(banner?.textContent).toBe('');
  });
});
