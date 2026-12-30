import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BUILD_COMMIT } from '../src/build-info.js';
import { PART_VERSION } from '../src/version.js';
import { frozenClock } from './board-world.js';
import { json } from './fake-board.js';
import { renderApp, testEnvironment } from './render.js';
import { advance } from './silent-server.js';
import { UpdatesWorld, updateState } from './updates-world.js';

const READY = 'Version 0.0.9 of this page is ready.';
const ANY_READY = /of this page is ready\.$/;
const MINUTE = 60_000;
const commit = BUILD_COMMIT ?? 'abcdef012345';

let world: UpdatesWorld;
let visibility: DocumentVisibilityState;

const serving = (body: unknown) => () => json(200, body);
const newer = serving({ version: '0.0.9', commit: 'f'.repeat(40) });
const own = serving({ version: PART_VERSION, commit: `${commit}${'0'.repeat(28)}` });

const render = (path = '/') => {
  const environment = testEnvironment();
  vi.stubGlobal('fetch', world.fetch);
  return {
    environment,
    ...renderApp({ path, check: world.check, clock: frozenClock, environment }),
  };
};

const show = (next: DocumentVisibilityState): void => {
  visibility = next;
  document.dispatchEvent(new Event('visibilitychange'));
};

const opened = async (path = '/') => {
  const app = render(path);
  await screen.findByRole('banner');
  return app;
};

beforeEach(() => {
  world = new UpdatesWorld();
  visibility = 'visible';
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.stubEnv('DEV', false);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('a new version of the page', () => {
  it.each([
    ['another version', newer, '0.0.9'],
    ['another commit', serving({ version: PART_VERSION, commit: 'f'.repeat(40) }), PART_VERSION],
    ['the same build', own, null],
    ['the same version with no commit', serving({ version: PART_VERSION }), null],
    ['no file', () => new Response(null, { status: 404 }), null],
    ['the index page', () => new Response('<!doctype html><title>Rumo</title>'), null],
    ['another document', serving({ name: 'rumo' }), null],
  ])('[web-713] with %s served, says so only when it differs', async (_name, page, version) => {
    world.page = page;
    await opened();
    await advance(MINUTE);
    expect(world.pageAsks).toBe(1);
    expect(screen.queryByText(ANY_READY)?.textContent ?? null).toBe(
      version === null ? null : `Version ${version} of this page is ready.`,
    );
  });

  it('[web-713] names the version the server has now, also when it changes again', async () => {
    world.page = newer;
    await opened();
    await advance(MINUTE);
    expect(await screen.findByText(READY)).toBeInTheDocument();

    world.page = serving({ version: '0.0.10' });
    await advance(MINUTE);
    expect(await screen.findByText('Version 0.0.10 of this page is ready.')).toBeInTheDocument();
    expect(screen.queryByText(READY)).not.toBeInTheDocument();
  });

  it('[web-714] asks once a minute while it is visible and on coming back, never while hidden', async () => {
    world.page = own;
    await opened();
    expect(world.pageAsks).toBe(0);
    await advance(MINUTE);
    await advance(MINUTE);
    expect(world.pageAsks).toBe(2);

    show('hidden');
    await advance(5 * MINUTE);
    expect(world.pageAsks).toBe(2);

    world.page = newer;
    show('visible');
    expect(await screen.findByText(READY)).toBeInTheDocument();
    expect(world.pageAsks).toBe(3);
  });

  it('[web-714] asks nothing inside the client app or the Android app', async () => {
    vi.stubGlobal('rumoBridge', { kind: 'client-app', listServers: async () => [] });
    world.page = newer;
    render();
    await advance(2 * MINUTE);
    expect(world.pageAsks).toBe(0);
  });

  it('[web-714] asks nothing in the development server', async () => {
    vi.stubEnv('DEV', true);
    world.page = newer;
    await opened();
    await advance(2 * MINUTE);
    expect(world.pageAsks).toBe(0);
  });

  it('[web-715] reloads only on Reload, and is gone when the server serves this page again', async () => {
    world.page = newer;
    const { user, environment } = await opened();
    await advance(MINUTE);
    await user.click(await screen.findByRole('button', { name: 'Reload' }));
    expect(environment.reload).toHaveBeenCalledOnce();

    world.page = own;
    await advance(MINUTE);
    await waitFor(() => expect(screen.queryByText(ANY_READY)).not.toBeInTheDocument());
    expect(environment.reload).toHaveBeenCalledOnce();
  });

  it('[web-715] leaves an open dialog and what was typed in it where they are', async () => {
    world.machines = [{ name: 'laptop', clientStatus: 'current' }];
    world.page = newer;
    const { user, environment } = await opened();
    const header = within(screen.getByRole('banner'));
    await user.click(await header.findByRole('button', { name: 'New task' }));
    const prompt = await screen.findByRole('textbox', { name: /prompt/i });
    await user.type(prompt, 'not sent yet');
    await advance(MINUTE);
    expect(await screen.findByText(READY)).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(prompt).toHaveValue('not sent yet');
    expect(environment.reload).not.toHaveBeenCalled();
  });

  it('[web-716] asks at once when the update state says the served page changed', async () => {
    world.page = own;
    world.update = updateState({
      installedWeb: PART_VERSION,
      latest: { server: null, web: '0.0.9' },
    });
    const { user } = await opened('/settings/updates');
    const update = await screen.findByRole('button', { name: 'Update browser client' });
    world.page = newer;
    world.update = updateState({ installedWeb: '0.0.9' });
    await user.click(update);
    expect(await screen.findByText(READY)).toBeInTheDocument();
    expect(world.pageAsks).toBe(1);
  });
});
