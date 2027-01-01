import { CliError, UsageError } from '../../errors.js';
import {
  PROFILE_ALIASES,
  checkEndpointProfileDraft,
  profileEngineValue,
  readEndpointProfiles,
  removeEndpointProfile,
  saveEndpointProfile,
  type EndpointProfile,
  type EndpointProfileDraft,
} from '../../worker/engines/claude/profiles.js';
import type { Context } from '../context.js';
import { readSecretFromFile } from '../setup/init.js';
import { refuseInRun } from '../tasks/support.js';

export interface ProfileAddOptions {
  readonly baseUrl: string;
  readonly model?: string;
  readonly fable?: string;
  readonly opus?: string;
  readonly sonnet?: string;
  readonly haiku?: string;
  readonly subagent?: string;
  readonly structuredOutputs?: boolean;
  readonly keyFile?: string;
  readonly replace?: boolean;
}

export interface ProfileListOptions {
  readonly json?: boolean;
}

const MODEL_KEYS = [...PROFILE_ALIASES, 'subagent'] as const;

function modelsOf(options: ProfileAddOptions): EndpointProfile['models'] {
  const resolved = MODEL_KEYS.map((key) => [key, options[key] ?? options.model] as const);
  const missing = resolved.filter(([, model]) => model === undefined).map(([key]) => `--${key}`);
  if (missing.length > 0) {
    throw new UsageError(`missing ${missing.join(', ')} (or pass --model to fill every alias)`);
  }
  return Object.fromEntries(resolved) as EndpointProfile['models'];
}

async function keyOf(ctx: Context, name: string, options: ProfileAddOptions): Promise<string> {
  if (options.keyFile !== undefined) return readSecretFromFile(options.keyFile, 'key');
  const { prompts } = ctx.rt;
  if (prompts === null) {
    throw new UsageError('--key-file is required (there is no terminal to ask on)');
  }
  const answer = await prompts.secret(`Key for ${name}`);
  if (answer === null) throw new CliError('cancelled');
  return answer.trim();
}

export async function runProfileAdd(
  ctx: Context,
  name: string,
  options: ProfileAddOptions,
): Promise<void> {
  refuseInRun(ctx, 'rumo engines profile add');
  const replace = options.replace === true;
  const draft: EndpointProfileDraft = {
    name,
    baseUrl: options.baseUrl,
    models: modelsOf(options),
    structuredOutputs: options.structuredOutputs === true,
  };
  checkEndpointProfileDraft(ctx.dirs.config, draft, replace);
  const key = await keyOf(ctx, name, options);
  saveEndpointProfile(ctx.dirs.config, { ...draft, key }, replace, ctx.dryRun);
  if (ctx.dryRun) {
    ctx.out(`DRY save endpoint profile ${name}`);
    return;
  }
  ctx.out(
    `endpoint profile ${name} saved: tasks run on it with --engine ${profileEngineValue(name)}`,
  );
}

export function runProfileList(ctx: Context, options: ProfileListOptions): void {
  const { profiles, problem } = readEndpointProfiles(ctx.dirs.config);
  if (problem !== null) throw new CliError(problem);
  if (options.json === true) {
    ctx.out(
      JSON.stringify(
        profiles.map(({ name, baseUrl, models, structuredOutputs }) => ({
          name,
          engine: profileEngineValue(name),
          baseUrl,
          models,
          structuredOutputs,
          key: 'set',
        })),
      ),
    );
    return;
  }
  if (profiles.length === 0) {
    ctx.out('no endpoint profiles; add one with "rumo engines profile add"');
    return;
  }
  for (const profile of profiles) {
    const { models } = profile;
    ctx.out(`${profile.name}  ${profileEngineValue(profile.name)}  ${profile.baseUrl}`);
    ctx.out(`  ${MODEL_KEYS.map((key) => `${key} ${models[key]}`).join(' · ')}`);
    ctx.out(`  structured outputs ${profile.structuredOutputs ? 'on' : 'off'}`);
    ctx.out('  key set');
  }
}

export function runProfileRemove(ctx: Context, name: string): void {
  refuseInRun(ctx, 'rumo engines profile remove');
  removeEndpointProfile(ctx.dirs.config, name, ctx.dryRun);
  if (ctx.dryRun) {
    ctx.out(`DRY remove endpoint profile ${name}`);
    return;
  }
  ctx.out(`endpoint profile ${name} removed`);
}
