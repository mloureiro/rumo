// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const frontend = join(dirname(fileURLToPath(import.meta.url)), '..', 'frontend');

type Outcome = { kind: string; path: string; reason?: string } | null;
const folder = (path: string, repo: string | null = null) => ({ id: path, path, repo });
const rumo = folder('/w/rumo', 'x/rumo');
const notes = folder('/w/notes');
const docs = folder('/w/docs');

const reply = (folders: unknown[] | null, outcome: Outcome = null, connected = true) => ({
  connected,
  folders,
  readFailure: folders === null ? 'no config' : null,
  outcome,
});

const registered: [EventTarget, string, EventListener][] = [];
const closeSelf = vi.fn();
const calls: [string, unknown][] = [];
let answers: Record<string, unknown[]>;

const settle = () => vi.advanceTimersByTimeAsync(0);
const element = <T extends HTMLElement>(selector: string) => document.querySelector(selector) as T;
const rows = () => [...document.querySelectorAll<HTMLElement>('#list [data-path]')];
const removeOf = (path: string) =>
  rows()
    .find((row) => row.dataset.path === path)
    ?.querySelector<HTMLButtonElement>('button') as HTMLButtonElement;

async function open(replies: Record<string, unknown[]>) {
  const page = new DOMParser().parseFromString(
    readFileSync(join(frontend, 'folders.html'), 'utf8'),
    'text/html',
  );
  page.querySelectorAll('script').forEach((script) => script.remove());
  document.body.innerHTML = page.body.innerHTML;
  answers = replies;
  calls.length = 0;
  Object.assign(window, {
    __TAURI_INTERNALS__: {
      invoke: async (command: string, args?: unknown) => {
        calls.push([command, args]);
        if (command === 'close_self') return closeSelf();
        return await answers[command]?.shift();
      },
    },
  });
  Object.assign(HTMLElement.prototype, { scrollIntoView: vi.fn() });
  vi.resetModules();
  await import('../frontend/folders.js');
  await settle();
}

const click = async (node: HTMLElement) => {
  node.click();
  await settle();
};

beforeEach(() => {
  vi.useFakeTimers();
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

describe('[server-app-107] Folders window adds a folder', () => {
  it('lists the folders on open and puts focus in Add folder…', async () => {
    await open({ folders_state: [reply([rumo, notes])] });

    expect(rows().map((row) => row.dataset.path)).toEqual(['/w/rumo', '/w/notes']);
    expect(document.activeElement).toBe(element('#add'));
  });

  it('shows the added row with its mark, keeps focus on Add folder… and clears the mark after the saved duration', async () => {
    await open({
      folders_state: [reply([rumo])],
      folders_add: [reply([rumo, notes], { kind: 'added', path: '/w/notes' })],
    });

    await click(element('#add'));

    expect(calls.map(([command]) => command)).toEqual(['folders_state', 'folders_add']);
    expect(rows().map((row) => row.dataset.path)).toEqual(['/w/rumo', '/w/notes']);
    expect(rows()[1]?.querySelector('.mark')?.textContent).toBe('Added');
    expect(element('#live').textContent).toBe('Added /w/notes.');
    expect(document.activeElement).toBe(element('#add'));

    await vi.advanceTimersByTimeAsync(3000);

    expect(document.querySelector('.mark')).toBeNull();
  });

  it('changes nothing and returns focus when the picker is cancelled', async () => {
    await open({
      folders_state: [reply([rumo])],
      folders_add: [reply([rumo], { kind: 'cancelled', path: '' })],
    });

    await click(element('#add'));

    expect(rows()).toHaveLength(1);
    expect(document.querySelector('.mark')).toBeNull();
    expect(document.activeElement).toBe(element('#add'));
  });

  it('marks the already listed row and scrolls it into view', async () => {
    await open({
      folders_state: [reply([rumo, notes])],
      folders_add: [reply([rumo, notes], { kind: 'already-listed', path: '/w/rumo' })],
    });

    await click(element('#add'));

    expect(rows()[0]?.querySelector('.mark')?.textContent).toBe('Already listed');
    expect(HTMLElement.prototype.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
  });

  it('shows the CLI reason in a failure block and keeps the list', async () => {
    await open({
      folders_state: [reply([rumo])],
      folders_add: [reply([rumo], { kind: 'add-failed', path: '/w/x', reason: 'limit reached' })],
    });

    await click(element('#add'));

    expect(element('#status-head').textContent).toBe('The folder could not be added');
    expect(element('#status-text').textContent).toBe('limit reached');
    expect(rows()).toHaveLength(1);
    expect(document.activeElement).toBe(element('#status-head'));
  });

  it('re-reads the list when the window regains focus', async () => {
    await open({ folders_state: [reply([rumo]), reply([rumo, notes])] });

    window.dispatchEvent(new Event('focus'));
    await settle();

    expect(rows()).toHaveLength(2);
  });
});

describe('[server-app-108] Folders window removes a folder', () => {
  it('drops the removed row and moves focus to the next row’s Remove', async () => {
    await open({
      folders_state: [reply([rumo, notes, docs])],
      folders_remove: [reply([rumo, docs], { kind: 'removed', path: '/w/notes' })],
    });

    await click(removeOf('/w/notes'));

    expect(calls[1]).toEqual(['folders_remove', { path: '/w/notes' }]);
    expect(rows().map((row) => row.dataset.path)).toEqual(['/w/rumo', '/w/docs']);
    expect(element('#live').textContent).toBe('Removed /w/notes.');
    expect(document.activeElement).toBe(removeOf('/w/docs'));
  });

  it('moves focus to the previous row’s Remove when the last row goes', async () => {
    await open({
      folders_state: [reply([rumo, notes])],
      folders_remove: [reply([rumo], { kind: 'removed', path: '/w/notes' })],
    });

    await click(removeOf('/w/notes'));

    expect(document.activeElement).toBe(removeOf('/w/rumo'));
  });

  it('moves focus to the nearest previous row’s Remove when the last of three rows goes', async () => {
    await open({
      folders_state: [reply([rumo, notes, docs])],
      folders_remove: [reply([rumo, notes], { kind: 'removed', path: '/w/docs' })],
    });

    await click(removeOf('/w/docs'));

    expect(document.activeElement).toBe(removeOf('/w/notes'));
  });

  it('shows the in-use line under that row and keeps the row', async () => {
    await open({
      folders_state: [reply([rumo, notes])],
      folders_remove: [reply([rumo, notes], { kind: 'in-use', path: '/w/rumo' })],
    });

    await click(removeOf('/w/rumo'));

    expect(rows()[0]?.querySelector('.message')?.textContent).toContain('Not removed');
    expect(rows()[1]?.querySelector('.message')).toBeNull();
    expect(document.activeElement).toBe(removeOf('/w/rumo'));
  });
});

describe('[server-app-107] Folders window closing', () => {
  const escape = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));

  it('closes on Escape when idle', async () => {
    await open({ folders_state: [reply([rumo])] });

    escape();

    expect(closeSelf).toHaveBeenCalledTimes(1);
  });

  it('ignores Escape while a call is in flight', async () => {
    let finish: (value: unknown) => void = () => undefined;
    const pending = new Promise((resolve) => {
      finish = resolve;
    });
    await open({ folders_state: [reply([rumo])], folders_add: [pending] });

    element('#add').click();
    await settle();
    escape();

    expect(closeSelf).not.toHaveBeenCalled();
    finish(reply([rumo], { kind: 'cancelled', path: '' }));
    await settle();
    escape();

    expect(closeSelf).toHaveBeenCalledTimes(1);
  });
});
