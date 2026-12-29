import { vi } from 'vitest';

import { createBrowserRegistry, type ConnectionCheck } from '../src/servers/index.js';
import { frozenClock, type SeedTask } from './board-world.js';
import { PagesWorld } from './pages-world.js';
import { PAGE_ORIGIN, alreadyUnlocked, renderApp } from './render.js';
import { media } from './setup.js';

const B_ORIGIN = 'https://b.example';

export const openTwoServers = async (
  path: string,
  onB: SeedTask,
  prepare: (a: PagesWorld, b: PagesWorld) => Promise<unknown> = async () => undefined,
  clock = frozenClock,
) => {
  media.phone = false;
  const a = new PagesWorld({ session: 'not-required' });
  await a.seed({ id: 'a1', title: 'On A', status: 'todo' });
  const b = new PagesWorld({ session: 'not-required' });
  await b.seed(onB);
  await prepare(a, b);
  const registry = createBrowserRegistry({ pageOrigin: PAGE_ORIGIN });
  const added = await registry.add({ name: 'Server B', address: B_ORIGIN });
  if (!added.ok) throw new Error('the server was not added');
  vi.stubGlobal(
    'fetch',
    vi.fn((input: string | URL, init?: RequestInit) =>
      (new URL(String(input), PAGE_ORIGIN).origin === B_ORIGIN ? b : a).fetch(input, init),
    ),
  );
  const check: ConnectionCheck = async (server, transport) =>
    (server.id === added.entry.id ? b : a).check(server, transport);
  const view = renderApp({
    path,
    registry,
    check,
    inspectKeys: alreadyUnlocked,
    clock,
  });
  return { ...view, a, b };
};
