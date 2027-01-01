import { readFileSync } from 'node:fs';
import path from 'node:path';

import { catalogEngines, type CatalogEngine } from '@rumo/contract';

import { writeAtomic } from '../../profile/files.js';
import type { EngineFamily, EngineHost, EngineProbe } from './engine.js';
import { listCodexModels } from './codex/models.js';
import { probeRange, type VersionRange } from './codex/probe.js';

const PROBES_FILE = 'engines.json';
const NOT_PROBED = 'not probed yet: restart the worker';
const MAX_VERSION = 64;
const MAX_PROBLEM = 512;

const RANGES: Readonly<Record<string, (version: string | null) => VersionRange>> = {
  codex: probeRange,
};

const MODEL_LISTS: Readonly<
  Record<string, (host: EngineHost) => Promise<NonNullable<CatalogEngine['models']> | null>>
> = {
  codex: listCodexModels,
};

export function probesFile(stateDir: string): string {
  return path.join(stateDir, PROBES_FILE);
}

export function unprobedEntry(id: string): CatalogEngine {
  return id in RANGES
    ? { id, version: null, supported: false, problem: NOT_PROBED }
    : { id, version: null, supported: true };
}

function entryOf(id: string, probe: EngineProbe | null): CatalogEngine {
  if (probe === null) return unprobedEntry(id);
  const version = probe.version === null ? null : probe.version.slice(0, MAX_VERSION);
  const range = RANGES[id];
  if (range === undefined) return { id, version, supported: true };
  if (!probe.installed) {
    return { id, version: null, supported: false, problem: 'it is not installed' };
  }
  const found = range(probe.version);
  return {
    id,
    version,
    supported: found.supported,
    ...(found.problem === null ? {} : { problem: found.problem.slice(0, MAX_PROBLEM) }),
  };
}

async function probeOf(family: EngineFamily, host: EngineHost): Promise<EngineProbe | null> {
  try {
    return await family.select(null, host).probe();
  } catch {
    return null;
  }
}

async function withModels(entry: CatalogEngine, host: EngineHost): Promise<CatalogEngine> {
  const list = MODEL_LISTS[entry.id];
  if (list === undefined || !entry.supported) return entry;
  const models = await list(host);
  return models === null || models.length === 0 ? entry : { ...entry, models };
}

export async function recordProbes(
  host: EngineHost,
  families: readonly EngineFamily[],
): Promise<void> {
  const entries = await Promise.all(
    families.map(async (family) =>
      withModels(entryOf(family.id, await probeOf(family, host)), host),
    ),
  );
  writeAtomic(probesFile(host.stateDir), `${JSON.stringify(entries)}\n`, 0o600);
}

export function readProbes(stateDir: string): CatalogEngine[] | null {
  try {
    return catalogEngines.parse(JSON.parse(readFileSync(probesFile(stateDir), 'utf8')));
  } catch {
    return null;
  }
}
