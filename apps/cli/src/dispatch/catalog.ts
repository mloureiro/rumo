import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { SEALED_LIMITS, catalogEngines, setCatalogRoute, type CatalogEngine } from '@rumo/contract';
import { bindings, blindIndex, seal } from '@rumo/sealing';
import { parse } from 'yaml';

import { oneLine } from '../domain/rules.js';
import type { Session } from '../transport/session.js';
import type { EngineHost } from '../worker/engines/engine.js';
import { selectEngine } from '../worker/engines/registry.js';
import type { Lane } from './config.js';
import { enabledPlugins, pluginSources } from './plugins.js';

export interface CatalogSkill {
  readonly name: string;
  readonly description: string | null;
}

const FRONT_MATTER = /^---\r?\n([\s\S]*?)\r?\n---/;
const DESCRIPTION_MAX = 200;

function entryOf(fallback: string, file: string, named: boolean): CatalogSkill | null {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return null;
  }
  const head = FRONT_MATTER.exec(text)?.[1];
  let meta: unknown;
  try {
    meta = head === undefined ? null : parse(head);
  } catch {
    meta = null;
  }
  const fields = meta !== null && typeof meta === 'object' ? (meta as Record<string, unknown>) : {};
  const invocable = fields['user-invocable'];
  if (invocable === false || invocable === 'false') return null;
  const { name, description } = fields;
  const flat = typeof description === 'string' ? oneLine(description, DESCRIPTION_MAX) : '';
  return {
    name: named && typeof name === 'string' && name !== '' ? name : fallback,
    description: flat === '' ? null : flat,
  };
}

function listDir(dir: string): string[] {
  try {
    return readdirSync(dir).sort();
  } catch {
    return [];
  }
}

function skillsIn(skillsDir: string, prefix: string): CatalogSkill[] {
  return listDir(skillsDir).flatMap((folder) => {
    const skill = entryOf(folder, path.join(skillsDir, folder, 'SKILL.md'), true);
    return skill === null ? [] : [{ ...skill, name: `${prefix}${skill.name}` }];
  });
}

function commandsIn(commandsDir: string, prefix: string): CatalogSkill[] {
  return listDir(commandsDir).flatMap((file) => {
    if (!file.endsWith('.md')) return [];
    const command = entryOf(file.slice(0, -'.md'.length), path.join(commandsDir, file), false);
    return command === null ? [] : [{ ...command, name: `${prefix}${command.name}` }];
  });
}

function syncedIn(skillsDir: string): CatalogSkill[] {
  const synced = path.join(skillsDir, 'synced');
  return listDir(synced).flatMap((id) => skillsIn(path.join(synced, id), ''));
}

function unique(skills: readonly CatalogSkill[]): CatalogSkill[] {
  const seen = new Set<string>();
  return skills.filter((skill) => !seen.has(skill.name) && seen.add(skill.name));
}

function pluginSkills(
  configRoot: string,
  settingsFiles: readonly string[],
  directory: string | null,
): CatalogSkill[] {
  return pluginSources(configRoot, enabledPlugins(settingsFiles), directory).flatMap(
    ({ prefix, installPath }) => [
      ...skillsIn(path.join(installPath, 'skills'), `${prefix}:`),
      ...commandsIn(path.join(installPath, 'commands'), `${prefix}:`),
    ],
  );
}

function withoutDescriptions(skills: readonly CatalogSkill[]): CatalogSkill[] {
  return skills.map(({ name }) => ({ name, description: null }));
}

function bareDirs(
  dirs: Readonly<Record<string, readonly CatalogSkill[]>>,
): Record<string, CatalogSkill[]> {
  return Object.fromEntries(
    Object.entries(dirs).map(([directory, listed]) => [directory, withoutDescriptions(listed)]),
  );
}

function codexSkills(
  host: EngineHost,
  directories: readonly string[],
): { skills: CatalogSkill[]; dirs: Record<string, CatalogSkill[]> } {
  const roots = selectEngine('codex', host).skillRoots();
  const skills = unique(skillsIn(path.join(roots.user, 'skills'), ''));
  const general = new Set(skills.map((skill) => skill.name));
  const dirs: Record<string, CatalogSkill[]> = {};
  for (const directory of directories) {
    const listed = unique(skillsIn(path.join(roots.project(directory), 'skills'), '')).filter(
      (skill) => !general.has(skill.name),
    );
    if (listed.length > 0) dirs[directory] = listed;
  }
  return { skills, dirs };
}

export function catalogDocument(
  host: EngineHost,
  directories: readonly string[],
  lanes: readonly Lane[],
  engines: readonly CatalogEngine[],
): string {
  const roots = selectEngine(null, host).skillRoots();
  const root = roots.user;
  const userSettings = path.join(root, 'settings.json');
  const skills = unique([
    ...skillsIn(path.join(root, 'skills'), ''),
    ...syncedIn(path.join(root, 'skills')),
    ...commandsIn(path.join(root, 'commands'), ''),
    ...pluginSkills(root, [userSettings], null),
  ]);
  const general = new Set(skills.map((skill) => skill.name));
  const dirs: Record<string, CatalogSkill[]> = {};
  for (const directory of directories) {
    const own = roots.project(directory);
    const listed = unique([
      ...skillsIn(path.join(own, 'skills'), ''),
      ...commandsIn(path.join(own, 'commands'), ''),
      ...pluginSkills(
        root,
        [userSettings, path.join(own, 'settings.json'), path.join(own, 'settings.local.json')],
        directory,
      ),
    ]).filter((skill) => !general.has(skill.name));
    if (listed.length > 0) dirs[directory] = listed;
  }
  const laneList = lanes.map(({ name, default: isDefault }) => ({ name, default: isDefault }));
  const engineList = catalogEngines.parse(engines);
  const codex = engineList.some((entry) => entry.id === 'codex' && entry.supported)
    ? codexSkills(host, directories)
    : null;
  const full = JSON.stringify({
    skills,
    dirs,
    lanes: laneList,
    engines: engineList,
    ...(codex === null ? {} : { engineSkills: { codex } }),
  });
  if (Buffer.byteLength(full, 'utf8') <= SEALED_LIMITS['machine.catalog']) return full;
  return JSON.stringify({
    skills: withoutDescriptions(skills),
    dirs: bareDirs(dirs),
    lanes: laneList,
    engines: engineList,
    ...(codex === null
      ? {}
      : {
          engineSkills: {
            codex: { skills: withoutDescriptions(codex.skills), dirs: bareDirs(codex.dirs) },
          },
        }),
  });
}

export async function sendCatalog(
  s: Session,
  host: EngineHost,
  directories: readonly string[],
  lanes: readonly Lane[],
  engines: readonly CatalogEngine[],
): Promise<boolean> {
  if (s.dryRun) return false;
  const document = catalogDocument(host, directories, lanes, engines);
  const index = await blindIndex(s.keys, `catalog:${s.machine}:${document}`);
  if (index === s.info.catalogIndex) return false;
  await s.command(setCatalogRoute, {
    catalog: await seal(s.keys, bindings.machineDocument('machine.catalog', s.machine), document),
    index,
  });
  return true;
}
