// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';

const frontend = join(dirname(fileURLToPath(import.meta.url)), '..', 'frontend');

const view = (status: string, canClose = true) => ({
  fields: [{ count: 0 }, { count: 0 }],
  status,
  can_close: canClose,
  connect_enabled: false,
});

async function open(state: unknown) {
  const page = new DOMParser().parseFromString(
    readFileSync(join(frontend, 'connect.html'), 'utf8'),
    'text/html',
  );
  page.querySelectorAll('script').forEach((script) => script.remove());
  document.body.innerHTML = page.body.innerHTML;
  Object.assign(window, {
    __TAURI_INTERNALS__: { invoke: async () => state },
  });
  vi.resetModules();
  await import('../frontend/connect.js');
  await new Promise((resolve) => setTimeout(resolve, 0));
}

afterEach(() => {
  vi.restoreAllMocks();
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

  it('carries no region attributes when nothing failed', async () => {
    await open(view('', true));
    const reason = document.querySelector<HTMLElement>('#status-text');

    expect(reason?.hasAttribute('tabindex')).toBe(false);
    expect(reason?.hasAttribute('role')).toBe(false);
    expect(reason?.hasAttribute('aria-label')).toBe(false);
  });
});
