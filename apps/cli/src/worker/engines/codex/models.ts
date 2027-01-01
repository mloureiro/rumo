import { EFFORTS, MAX_ENGINE_MODELS, modelName } from '@rumo/contract';

import { isRecord } from '../../../domain/values.js';
import type { EngineHost } from '../engine.js';
import { defaultStarter, signalGroup } from './run.js';
import { openRpcPeer } from './rpc.js';
import type { CodexModel } from './thread-config.js';
import { PART_VERSION } from '../../../version.js';

const LIST_TIMEOUT_MS = 15_000;
const PAGE_SIZE = 100;
const MAX_PAGES = 20;
const NAME_MAX = 128;

function effortsOf(value: unknown): CodexModel['efforts'] {
  const listed = Array.isArray(value)
    ? value.flatMap((option) => (isRecord(option) ? [option.reasoningEffort] : []))
    : [];
  return EFFORTS.filter((effort) => listed.includes(effort));
}

function modelOf(value: unknown): CodexModel | null {
  if (!isRecord(value) || value.hidden === true) return null;
  const id = modelName.safeParse(value.model);
  if (!id.success) return null;
  const display = typeof value.displayName === 'string' ? value.displayName.trim() : '';
  return {
    id: id.data,
    name: (display === '' ? id.data : display).slice(0, NAME_MAX),
    efforts: effortsOf(value.supportedReasoningEfforts),
    ...(value.isDefault === true ? { default: true as const } : {}),
  };
}

export async function listCodexModels(host: EngineHost): Promise<CodexModel[] | null> {
  const child = (host.start ?? defaultStarter)(['app-server'], {
    cwd: host.rt.homedir,
    env: host.rt.env,
  });
  const rpc = openRpcPeer(child);
  child.on('error', () => undefined);
  let timer: NodeJS.Timeout | undefined;
  const listing = (async (): Promise<CodexModel[]> => {
    await rpc.request('initialize', {
      clientInfo: { name: 'rumo', title: null, version: PART_VERSION },
      capabilities: null,
    });
    rpc.notify('initialized');
    const models: CodexModel[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const answer: unknown = await rpc.request('model/list', {
        cursor,
        limit: PAGE_SIZE,
        includeHidden: false,
      });
      if (!isRecord(answer) || !Array.isArray(answer.data)) {
        throw new Error('the app-server answered model/list without a list');
      }
      for (const item of answer.data) {
        const model = modelOf(item);
        if (model !== null) models.push(model);
      }
      if (typeof answer.nextCursor !== 'string') break;
      cursor = answer.nextCursor;
    }
    return models.slice(0, MAX_ENGINE_MODELS);
  })();
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error('model/list timed out'));
    }, LIST_TIMEOUT_MS);
  });
  try {
    return await Promise.race([listing, timeout]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    child.stdin?.end();
    signalGroup(child, 'SIGTERM');
  }
}
