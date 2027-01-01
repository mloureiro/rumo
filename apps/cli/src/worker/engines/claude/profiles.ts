import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { EFFORTS, modelName, type CatalogEngine } from '@rumo/contract';
import { z } from 'zod';

import { CliError, UsageError } from '../../../errors.js';
import { assertSecretFile, writeSecretFile } from '../../../profile/files.js';

export const PROFILE_ALIASES = ['fable', 'opus', 'sonnet', 'haiku'] as const;
export const MAX_ENDPOINT_PROFILES = 16;

const PROFILES_FILE = 'endpoint-profiles.json';
const PROFILE_NAME = /^[a-z0-9][a-z0-9-]{0,31}$/;
const KEY_MAX = 4096;
const KEY_CHARACTERS = /^[^\s\p{Cc}]+$/u;
const LOOPBACK_HOSTS = ['localhost', '127.0.0.1', '[::1]'];
const KIMI_CODE_HOSTS = ['api.kimi.ai', 'api.kimi.com'];
const OPEN_PLATFORM_URL = 'https://api.moonshot.ai/anthropic';

type ModelKey = (typeof PROFILE_ALIASES)[number] | 'subagent';

export interface EndpointProfile {
  readonly name: string;
  readonly baseUrl: string;
  readonly key: string;
  readonly models: Readonly<Record<ModelKey, string>>;
  readonly structuredOutputs: boolean;
}

export type EndpointProfileDraft = Omit<EndpointProfile, 'key'>;

const storedProfile = z
  .object({
    baseUrl: z.string().refine(acceptedBaseUrl),
    key: z.string().min(1).max(KEY_MAX).regex(KEY_CHARACTERS),
    models: z
      .object({
        fable: modelName,
        opus: modelName,
        sonnet: modelName,
        haiku: modelName,
        subagent: modelName,
      })
      .strict(),
    structuredOutputs: z.boolean(),
  })
  .strict();

const storedFile = z
  .object({
    version: z.literal(1),
    profiles: z.record(z.string().regex(PROFILE_NAME), storedProfile),
  })
  .strict();

export function endpointProfilesFile(configDir: string): string {
  return path.join(configDir, PROFILES_FILE);
}

export function profileEngineValue(name: string): string {
  return `claude:${name}`;
}

export function checkBaseUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new UsageError('--base-url is not a valid URL');
  }
  const loopback = url.protocol === 'http:' && LOOPBACK_HOSTS.includes(url.hostname);
  if (url.protocol !== 'https:' && !loopback) {
    throw new UsageError('--base-url must be https (http is accepted only for localhost)');
  }
  if (url.username !== '' || url.password !== '' || raw.includes('?') || raw.includes('#')) {
    throw new UsageError('--base-url must not carry user info, a query or a fragment');
  }
  if (
    KIMI_CODE_HOSTS.includes(url.hostname) &&
    (url.pathname === '/coding' || url.pathname.startsWith('/coding/'))
  ) {
    throw new UsageError(
      `the Kimi Code subscription forbids unattended use; use the Open Platform URL ${OPEN_PLATFORM_URL}`,
    );
  }
  return `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, '')}`;
}

function acceptedBaseUrl(raw: string): boolean {
  try {
    checkBaseUrl(raw);
    return true;
  } catch {
    return false;
  }
}

function checkDraft<T extends EndpointProfileDraft>(profile: T): T {
  if (!PROFILE_NAME.test(profile.name)) {
    throw new UsageError(
      `the profile name ${JSON.stringify(profile.name.slice(0, 40))} must be lowercase letters, digits and dashes, at most 32 characters`,
    );
  }
  const baseUrl = checkBaseUrl(profile.baseUrl);
  for (const [alias, model] of Object.entries(profile.models)) {
    if (!modelName.safeParse(model).success) {
      throw new UsageError(`the ${alias} model ${JSON.stringify(model.slice(0, 40))} is not valid`);
    }
  }
  return { ...profile, baseUrl };
}

function checkKey(key: string): void {
  if (key.trim() === '') throw new UsageError('the key is empty');
  if (key.length > KEY_MAX) throw new UsageError(`the key is longer than ${KEY_MAX} characters`);
  if (!KEY_CHARACTERS.test(key)) {
    throw new UsageError('the key must not contain whitespace or control characters');
  }
}

function toProfile(name: string, entry: z.infer<typeof storedProfile>): EndpointProfile {
  return { name, ...entry };
}

export function readEndpointProfiles(configDir: string): {
  readonly profiles: readonly EndpointProfile[];
  readonly problem: string | null;
} {
  const file = endpointProfilesFile(configDir);
  const none = (problem: string | null) => ({ profiles: [], problem });
  if (!existsSync(file)) return none(null);
  try {
    assertSecretFile(file, 'the endpoint profiles file');
  } catch (error) {
    return none(error instanceof Error ? error.message : String(error));
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return none(`${file} is not valid JSON; remove it and add the profiles again`);
  }
  const result = storedFile.safeParse(parsed);
  if (!result.success) {
    return none(
      `${file} is not a version 1 endpoint profiles file; remove it and add the profiles again`,
    );
  }
  const profiles = Object.entries(result.data.profiles)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([name, entry]) => toProfile(name, entry));
  return { profiles, problem: null };
}

function readable(configDir: string): readonly EndpointProfile[] {
  const { profiles, problem } = readEndpointProfiles(configDir);
  if (problem !== null) throw new CliError(problem);
  return profiles;
}

function writeProfiles(configDir: string, profiles: readonly EndpointProfile[]): void {
  const document = {
    version: 1,
    profiles: Object.fromEntries(
      [...profiles]
        .sort((a, b) => (a.name < b.name ? -1 : 1))
        .map(({ name, ...entry }) => [name, entry]),
    ),
  };
  writeSecretFile(endpointProfilesFile(configDir), `${JSON.stringify(document, null, 2)}\n`);
}

export function loadEndpointProfile(configDir: string, name: string): EndpointProfile {
  const found = readable(configDir).find((profile) => profile.name === name);
  if (found === undefined) {
    throw new CliError(
      `the endpoint profile ${name} is not on this machine: add it with \`rumo engines profile add ${name}\`, or change the task's engine`,
    );
  }
  return found;
}

function profilesBeside(
  configDir: string,
  name: string,
  replace: boolean,
): readonly EndpointProfile[] {
  const existing = readable(configDir);
  const others = existing.filter((entry) => entry.name !== name);
  if (others.length < existing.length && !replace) {
    throw new UsageError(`endpoint profile ${name} exists; pass --replace to replace it`);
  }
  if (others.length >= MAX_ENDPOINT_PROFILES) {
    throw new UsageError(`at most ${MAX_ENDPOINT_PROFILES} endpoint profiles fit on a machine`);
  }
  return others;
}

export function checkEndpointProfileDraft(
  configDir: string,
  draft: EndpointProfileDraft,
  replace: boolean,
): void {
  profilesBeside(configDir, checkDraft(draft).name, replace);
}

export function saveEndpointProfile(
  configDir: string,
  profile: EndpointProfile,
  replace: boolean,
  dryRun = false,
): void {
  const checked = checkDraft(profile);
  checkKey(checked.key);
  const others = profilesBeside(configDir, checked.name, replace);
  if (!dryRun) writeProfiles(configDir, [...others, checked]);
}

export function removeEndpointProfile(configDir: string, name: string, dryRun = false): void {
  const existing = readable(configDir);
  const others = existing.filter((entry) => entry.name !== name);
  if (others.length === existing.length) {
    throw new UsageError(
      `no endpoint profile ${JSON.stringify(name.slice(0, 40))} on this machine`,
    );
  }
  if (!dryRun) writeProfiles(configDir, others);
}

export function profileCatalogEntries(
  configDir: string,
  claude: CatalogEngine,
): { readonly entries: CatalogEngine[]; readonly problem: string | null } {
  const { profiles, problem } = readEndpointProfiles(configDir);
  const entries = profiles.map((profile) => ({
    id: profileEngineValue(profile.name),
    version: claude.version,
    supported: claude.supported,
    ...(claude.problem === undefined ? {} : { problem: claude.problem }),
    models: PROFILE_ALIASES.map((alias) => ({
      id: alias,
      name: profile.models[alias],
      efforts: [...EFFORTS],
    })),
  }));
  return { entries, problem };
}
