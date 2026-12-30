import {
  autoClientUpdateRoute,
  backClientUpdateRoute,
  cancelClientUpdateRoute,
  checkClientUpdateRoute,
  getClientUpdateRoute,
  startClientUpdateRoute,
  type UiUpdateJob,
  type UiUpdateResult,
  type UiUpdateState,
} from '@rumo/contract';

import { isoAt, hours } from './board-world.js';
import { json } from './fake-board.js';
import { PagesWorld } from './pages-world.js';

export const updateState = (over: Partial<UiUpdateState> = {}): UiUpdateState => ({
  v: 1,
  installed: '0.0.1',
  latest: { server: null, web: null },
  lastCheck: { at: isoAt(-hours(1)), ok: true, reason: null, goodAt: isoAt(-hours(1)) },
  checking: false,
  job: null,
  result: null,
  auto: null,
  held: [],
  trust: 'checksum',
  blocked: null,
  canGoBack: null,
  goBackRefused: null,
  ...over,
});

export const updateJob = (over: Partial<UiUpdateJob> = {}): UiUpdateJob => ({
  kind: 'server',
  when: 'idle',
  by: 'owner',
  queuedAt: isoAt(-hours(1)),
  step: 'waiting',
  from: '0.0.1',
  to: '0.0.2',
  back: false,
  waitingFor: [],
  tasks: [],
  ...over,
});

export const updateResult = (over: Partial<UiUpdateResult> = {}): UiUpdateResult => ({
  kind: 'server',
  outcome: 'updated',
  reason: null,
  from: '0.0.1',
  to: '0.0.2',
  startedAt: isoAt(-hours(2)),
  endedAt: isoAt(-hours(1)),
  back: false,
  code: null,
  tasks: [],
  ...over,
});

export class UpdatesWorld extends PagesWorld {
  update: UiUpdateState = updateState();
  refusal: { status: number; code: string; message: string } | null = null;
  readonly asked: string[] = [];
  reads = 0;
  // What `/version.json` answers, and how often it was asked for.
  page: () => Response = () => new Response(null, { status: 404 });
  pageAsks = 0;
  // False: the update state cannot be read, while the server itself answers.
  reading = true;

  constructor() {
    super({ session: 'not-required' });
    this.features = ['server-update', 'settings-document'];
    const answer = this.fetch.getMockImplementation();
    this.fetch.mockImplementation(async (input, init) => {
      const { pathname } = new URL(String(input), 'http://localhost');
      if (pathname === '/version.json') {
        this.pageAsks += 1;
        return this.page();
      }
      if (pathname === getClientUpdateRoute.path) {
        this.reads += 1;
        if (!this.reading) return this.refused();
        return this.refusal === null || this.refusal.status !== 403
          ? json(200, this.update)
          : this.refused();
      }
      const command = [
        checkClientUpdateRoute,
        startClientUpdateRoute,
        cancelClientUpdateRoute,
        autoClientUpdateRoute,
        backClientUpdateRoute,
      ].find((route) => route.path === pathname);
      if (command === undefined) return answer!(input, init);
      this.asked.push(`${command.path.split('/').at(-1)} ${String(init?.body)}`);
      return this.refusal === null ? json(200, this.update) : this.refused();
    });
  }

  private refused(): Response {
    const { status, code, message } = this.refusal!;
    return json(status, { error: { code, message } });
  }
}
