import { DEFAULT_ENGINE, type CatalogEngine } from '@rumo/contract';

import { CliError } from '../../errors.js';
import type { TitleWriter } from '../auto-title.js';
import { claudeFamily } from './claude/family.js';
import { profileCatalogEntries } from './claude/profiles.js';
import { smallModelTitleWriter } from './claude/title.js';
import { codexFamily } from './codex/family.js';
import type { Context } from '../../commands/context.js';
import type { Engine, EngineFamily, EngineHost, ProcessStarter } from './engine.js';
import { readProbes, unprobedEntry } from './probe-store.js';

const ENGINE_VALUE = /^([a-z][a-z0-9-]{0,15})(?::([a-z0-9][a-z0-9-]{0,31}))?$/;

const FAMILIES: readonly EngineFamily[] = [claudeFamily, codexFamily];

export function runEngineValue(
  task: { readonly engine?: string | null | undefined },
  agent: string | null,
  agents: Readonly<Record<string, { readonly engine?: string | undefined }>>,
): string | null {
  return task.engine ?? (agent === null ? null : (agents[agent]?.engine ?? null));
}

export function parseEngineValue(value: string | null): { family: string; option: string | null } {
  if (value === null) return { family: claudeFamily.id, option: null };
  const parts = ENGINE_VALUE.exec(value);
  if (parts?.[1] === undefined)
    throw new CliError(`the engine ${JSON.stringify(value)} is not valid`);
  return { family: parts[1], option: parts[2] ?? null };
}

export function engineHost(
  ctx: Pick<Context, 'rt' | 'dirs'>,
  start?: ProcessStarter | undefined,
): EngineHost {
  return { rt: ctx.rt, configDir: ctx.dirs.config, stateDir: ctx.dirs.state, start };
}

export function titleWriterFor(host: EngineHost): TitleWriter {
  return smallModelTitleWriter(host.rt.exec);
}

export function selectEngine(value: string | null, host: EngineHost): Engine {
  const { family, option } = parseEngineValue(value);
  const found = FAMILIES.find((candidate) => candidate.id === family);
  if (found === undefined) throw new CliError(`the engine ${family} is not known to this worker`);
  return found.select(option, host);
}

export function missingEngine(value: string | null): string | null {
  const { family } = parseEngineValue(value);
  if (FAMILIES.some((candidate) => candidate.id === family)) return null;
  return family.charAt(0).toUpperCase() + family.slice(1);
}

export function localEngines(host: EngineHost, warn?: (line: string) => void): CatalogEngine[] {
  const probed = readProbes(host.stateDir) ?? [];
  const families = FAMILIES.map(
    (family) => probed.find((entry) => entry.id === family.id) ?? unprobedEntry(family.id),
  );
  const claude = families.find((entry) => entry.id === claudeFamily.id);
  if (claude === undefined) return families;
  const { entries, problem } = profileCatalogEntries(host.configDir, claude);
  if (problem !== null) warn?.(`endpoint profiles: ${problem}`);
  return [...families, ...entries];
}

export function claimableEngines(engines: readonly CatalogEngine[]): string[] {
  return [
    ...new Set([DEFAULT_ENGINE, ...engines.filter((entry) => entry.supported).map((e) => e.id)]),
  ];
}
