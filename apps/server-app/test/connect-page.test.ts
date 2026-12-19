// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const frontend = join(dirname(fileURLToPath(import.meta.url)), '..', 'frontend');

const view = (status: string | null, canClose = true) => ({
  fields: [{ count: 0 }, { count: 0 }],
  status,
  can_close: canClose,
  connect_enabled: false,
});

const registered: [string, EventListener][] = [];
const closeSelf = vi.fn();
let current: unknown;

const settle = () => vi.advanceTimersByTimeAsync(0);
const element = <T extends HTMLElement>(selector: string) => document.querySelector(selector) as T;

async function open(state: unknown) {
  const page = new DOMParser().parseFromString(
    readFileSync(join(frontend, 'connect.html'), 'utf8'),
    'text/html',
  );
  page.querySelectorAll('script').forEach((script) => script.remove());
  document.body.innerHTML = page.body.innerHTML;
  current = state;
  Object.assign(window, {
    __TAURI_INTERNALS__: {
      invoke: async (command: string) => (command === 'close_self' ? closeSelf() : current),
    },
  });
  vi.resetModules();
  await import('../frontend/connect.js');
  await settle();
}

beforeEach(() => {
  vi.useFakeTimers();
  closeSelf.mockReset();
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

describe('[server-app-105] Connect worker lead', () => {
  it('names the board set-up guide before Settings › Machines › Add machine', async () => {
    await open(view(null));
    expect(element('.lead').textContent?.replace(/\s+/g, ' ').trim()).toBe(
      'On the board, follow the set-up guide, or open Settings › Machines › Add machine. Paste the two values it shows here.',
    );
  });
});

describe('[server-app-101] Connect worker failure', () => {
  it('scrolls the status into view and focuses the headline without scrolling again', async () => {
    const scrollIntoView = vi.fn();
    Object.assign(HTMLElement.prototype, { scrollIntoView });
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');
    await open(view('Refused — token is for another machine'));

    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'end' });
    expect(scrollIntoView.mock.contexts[0]).toBe(document.querySelector('#status'));
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(document.activeElement).toBe(document.querySelector('#status-head'));
  });

  const overflow = (scrollHeight: number, clientHeight: number) => {
    Object.assign(HTMLElement.prototype, { scrollIntoView: vi.fn() });
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(scrollHeight);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(clientHeight);
  };

  it('makes an overflowing reason a focusable region named Failure reason', async () => {
    overflow(300, 160);
    await open(view('Refused — a very long reason'));
    const reason = document.querySelector<HTMLElement>('#status-text');

    expect(reason?.classList.contains('reason')).toBe(true);
    expect(reason?.getAttribute('tabindex')).toBe('0');
    expect(reason?.getAttribute('role')).toBe('region');
    expect(reason?.getAttribute('aria-label')).toBe('Failure reason');
  });

  it('leaves a reason that fits out of the tab order', async () => {
    overflow(43, 43);
    await open(view('Refused — token is for another machine'));
    const reason = document.querySelector<HTMLElement>('#status-text');

    expect(reason?.classList.contains('reason')).toBe(true);
    expect(reason?.hasAttribute('tabindex')).toBe(false);
    expect(reason?.hasAttribute('role')).toBe(false);
    expect(reason?.hasAttribute('aria-label')).toBe(false);
  });
});

describe('[server-app-103] Connect worker keyboard and focus', () => {
  const escape = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));

  async function startConnecting() {
    await open(view(null));
    current = view('Connecting…', false);
    element('#form').dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();
  }

  it('opens with focus in Machine token', async () => {
    await open(view(null));

    expect(document.activeElement).toBe(element('#token'));
  });

  it('moves focus to Close once the worker is connected', async () => {
    await startConnecting();
    current = view('Connected as mac-mini');
    await vi.advanceTimersByTimeAsync(250);

    expect(element<HTMLButtonElement>('#close').disabled).toBe(false);
    expect(document.activeElement).toBe(element('#close'));
  });

  it('describes the failure headline by its reason', async () => {
    await open(view(null));

    expect(element('#status-head').getAttribute('aria-describedby')).toBe('status-text');
  });

  it('closes the window on Escape', async () => {
    await open(view(null));

    escape();

    expect(closeSelf).toHaveBeenCalledTimes(1);
  });

  it('ignores Escape while the worker is connecting', async () => {
    await startConnecting();

    escape();

    expect(closeSelf).not.toHaveBeenCalled();
  });

  it('ignores Escape while an input method is composing', async () => {
    await open(view(null));

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', isComposing: true }));

    expect(closeSelf).not.toHaveBeenCalled();
  });
});
