// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const frontend = join(dirname(fileURLToPath(import.meta.url)), '..', 'frontend');
const NOW = Date.parse('2026-12-04T09:50:00Z');
const MINUTE = 60_000;

const codeValidFor = (ms: number) => ({
  type: 'pair-code',
  code: 'ABCD-1234',
  expiresAt: new Date(NOW + ms).toISOString(),
  validForSeconds: 600,
});

const registered: [EventTarget, string, EventListener][] = [];
const closeSelf = vi.fn();

function mount(pairState: () => Promise<unknown>, writeText = async () => undefined) {
  const page = new DOMParser().parseFromString(
    readFileSync(join(frontend, 'pair.html'), 'utf8'),
    'text/html',
  );
  page.querySelectorAll('script').forEach((script) => script.remove());
  document.body.innerHTML = page.body.innerHTML;
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  Object.assign(window, {
    __TAURI_INTERNALS__: {
      invoke: (command: string) => (command === 'close_self' ? closeSelf() : pairState()),
    },
  });
}

async function load() {
  vi.resetModules();
  await import('../frontend/pair.js');
  await vi.advanceTimersByTimeAsync(0);
}

async function open(pairState: () => Promise<unknown>, writeText = async () => undefined) {
  mount(pairState, writeText);
  await load();
}

function mutationOrder(container: string, text: string): () => string[] {
  const records: string[] = [];
  new MutationObserver((batch) => {
    for (const record of batch) {
      if (record.type === 'attributes' && (record.target as Element).matches(container)) {
        records.push('shown');
      }
      if (record.type === 'childList' && (record.target as Element).matches(text)) {
        records.push('text');
      }
    }
  }).observe(document.body, {
    attributes: true,
    attributeFilter: ['hidden'],
    childList: true,
    subtree: true,
  });
  return () => records;
}

const hidden = (selector: string) => document.querySelector<HTMLElement>(selector)?.hidden;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  closeSelf.mockReset();
  for (const target of [document, window]) {
    const add = target.addEventListener.bind(target);
    vi.spyOn(target, 'addEventListener').mockImplementation(((
      name: string,
      listener: EventListener,
    ) => {
      registered.push([target, name, listener]);
      add(name, listener);
    }) as typeof target.addEventListener);
  }
});

afterEach(() => {
  vi.restoreAllMocks();
  for (const [target, name, listener] of registered.splice(0)) {
    target.removeEventListener(name, listener);
  }
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe('[server-app-104] Pair a device copy failure', () => {
  it('says to select the text and press ⌘C on its own line and keeps the code and expiry on screen', async () => {
    await open(
      async () => codeValidFor(10 * MINUTE),
      async () => {
        throw new DOMException('Clipboard blocked', 'NotAllowedError');
      },
    );
    document.querySelector<HTMLButtonElement>('#copy-code')?.click();
    await vi.advanceTimersByTimeAsync(0);

    expect(document.querySelector('#copy-reason')?.textContent).toBe(
      'Could not copy. Select the text and press ⌘C.',
    );
    expect(hidden('#copy-failed')).toBe(false);
    expect(document.querySelector('#note')?.textContent).toContain('Enter it on the device within');
    expect(document.querySelector('#code')?.textContent).toBe('ABCD-1234');
    expect(document.querySelector('#copy-code span')?.textContent).toBe('Copy');
  });

  it('clears the copy failure on the next good copy', async () => {
    const writeText = vi
      .fn<() => Promise<undefined>>()
      .mockRejectedValueOnce(new Error('blocked'))
      .mockResolvedValue(undefined);
    await open(async () => codeValidFor(10 * MINUTE), writeText);
    const copy = document.querySelector<HTMLButtonElement>('#copy-code');
    copy?.click();
    await vi.advanceTimersByTimeAsync(0);
    copy?.click();
    await vi.advanceTimersByTimeAsync(0);

    expect(hidden('#copy-failed')).toBe(true);
    expect(document.querySelector('#copy-code span')?.textContent).toBe('Copied');
  });
});

describe('[server-app-094] Pair a device failure panel and expired code', () => {
  it('shows the failure panel when the pairing state cannot be read', async () => {
    await open(() => Promise.reject('socket closed'));

    expect(hidden('#failed')).toBe(false);
    expect(document.querySelector('#failed-head')?.textContent).toBe('No pairing code');
    expect(hidden('#reason')).toBe(false);
    expect(document.querySelector('#reason')?.textContent).toBe('socket closed');
    expect(document.querySelector('#failed-help')?.textContent).toContain(
      'Pairing needs the board running',
    );
  });

  it('replaces the code with the expired state when its time passes', async () => {
    await open(async () => codeValidFor(10 * MINUTE));
    expect(hidden('#shown')).toBe(false);

    await vi.advanceTimersByTimeAsync(10 * MINUTE);

    expect(hidden('#shown')).toBe(true);
    expect(hidden('#failed')).toBe(false);
    expect(hidden('#reason')).toBe(true);
    expect(document.querySelector('#failed-head')?.textContent).toBe('The code expired');
    expect(document.querySelector('#failed-help')?.textContent).toBe(
      'Choose Pair a device… in the menu-bar menu for a new code.',
    );
  });

  it('keeps the code while there is time left', async () => {
    await open(async () => codeValidFor(10 * MINUTE));

    await vi.advanceTimersByTimeAsync(10 * MINUTE - 1);

    expect(hidden('#shown')).toBe(false);
    expect(hidden('#failed')).toBe(true);
  });

  it('shows the expired state at load for a code already past its time', async () => {
    await open(async () => codeValidFor(-MINUTE));

    expect(hidden('#shown')).toBe(true);
    expect(document.querySelector('#failed-head')?.textContent).toBe('The code expired');
  });

  it('shows the expired state when the window regains focus after a sleep that skipped the timer', async () => {
    await open(async () => codeValidFor(10 * MINUTE));

    vi.setSystemTime(NOW + 11 * MINUTE);
    window.dispatchEvent(new Event('focus'));

    expect(hidden('#shown')).toBe(true);
    expect(document.querySelector('#failed-head')?.textContent).toBe('The code expired');
  });

  it('keeps the code on a focus event before its time', async () => {
    await open(async () => codeValidFor(10 * MINUTE));

    window.dispatchEvent(new Event('focus'));

    expect(hidden('#shown')).toBe(false);
  });
});

describe('[server-app-103] Pair a device keyboard and announcements', () => {
  it('closes the window on Escape', async () => {
    await open(async () => codeValidFor(10 * MINUTE));

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));

    expect(closeSelf).toHaveBeenCalledTimes(1);
  });

  it('shows the failure panel before its reason is written so a screen reader announces the text', async () => {
    mount(async () => ({ type: 'pair-failed', message: 'the board is not running' }));
    const order = mutationOrder('#failed', '#reason');
    await load();

    expect(order()).toEqual(['shown', 'text']);
  });

  it('shows the expired help before its text is written', async () => {
    mount(async () => codeValidFor(MINUTE));
    await load();
    const order = mutationOrder('#failed-help', '#failed-help');
    await vi.advanceTimersByTimeAsync(MINUTE);

    expect(order()).toEqual(['shown', 'text']);
  });

  it('shows the copy failure line before its text is written', async () => {
    await open(
      async () => codeValidFor(10 * MINUTE),
      async () => {
        throw new Error('blocked');
      },
    );
    const order = mutationOrder('#copy-failed', '#copy-reason');
    document.querySelector<HTMLButtonElement>('#copy-code')?.click();
    await vi.advanceTimersByTimeAsync(0);

    expect(order()).toEqual(['shown', 'text']);
  });
});
