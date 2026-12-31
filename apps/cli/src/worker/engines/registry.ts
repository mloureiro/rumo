import { DEFAULT_ENGINE, type CatalogEngine } from '@rumo/contract';

import { CliError } from '../../errors.js';
import type { TitleWriter } from '../auto-title.js';
import { claudeFamily } from './claude/family.js';
import { smallModelTitleWriter } from './claude/title.js';
import type { Context } from '../../commands/context.js';
import type { Engine, EngineFamily, EngineHost, ProcessStarter } from './engine.js';

const ENGINE_VALUE = /^([a-z][a-z0-9-]{0,15})(?::([a-z0-9][a-z0-9-]{0,31}))?$/;

const FAMILIES: readonly EngineFamily[] = [claudeFamily];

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

export async function localEngines(host: EngineHost): Promise<CatalogEngine[]> {
  return Promise.all(
    FAMILIES.map(async (family) => {
      const engine = family.select(null, host);
      const probe = await engine.probe();
      return {
        id: engine.value,
        version: probe.version?.slice(0, 64) ?? null,
        supported: probe.installed,
        ...(probe.installed
          ? {}
          : { problem: `${engine.labels.program} was not found on this machine` }),
      };
    }),
  );
}

export function claimableEngines(engines: readonly CatalogEngine[]): string[] {
  return [
    ...new Set([DEFAULT_ENGINE, ...engines.filter((entry) => entry.supported).map((e) => e.id)]),
  ];
}
