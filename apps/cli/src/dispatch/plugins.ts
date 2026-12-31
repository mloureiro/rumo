import { readFileSync } from 'node:fs';
import path from 'node:path';

export interface PluginSource {
  readonly prefix: string;
  readonly installPath: string;
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function recordOf(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function enabledPlugins(settingsFiles: readonly string[]): ReadonlySet<string> {
  const state = new Map<string, boolean>();
  for (const file of settingsFiles) {
    const plugins = recordOf(recordOf(readJson(file))?.enabledPlugins);
    if (plugins === null) continue;
    for (const [key, value] of Object.entries(plugins)) {
      if (typeof value === 'boolean') state.set(key, value);
    }
  }
  return new Set([...state].filter(([, on]) => on).map(([key]) => key));
}

function installPathFor(entries: unknown, directory: string | null): string | null {
  if (!Array.isArray(entries)) return null;
  const records = entries.flatMap((entry) => {
    const record = recordOf(entry);
    return record !== null && typeof record.installPath === 'string' && record.installPath !== ''
      ? [record]
      : [];
  });
  const own =
    directory === null
      ? undefined
      : records.find(
          (record) =>
            (record.scope === 'local' || record.scope === 'project') &&
            record.projectPath === directory,
        );
  const chosen = own ?? records.find((record) => record.scope === 'user');
  return chosen === undefined ? null : (chosen.installPath as string);
}

function prefixOf(key: string, installPath: string): string {
  const named = recordOf(readJson(path.join(installPath, '.claude-plugin', 'plugin.json')))?.name;
  if (typeof named === 'string' && named !== '') return named;
  const at = key.lastIndexOf('@');
  return at > 0 ? key.slice(0, at) : key;
}

export function pluginSources(
  configRoot: string,
  enabled: ReadonlySet<string>,
  directory: string | null,
): PluginSource[] {
  if (enabled.size === 0) return [];
  const installed = recordOf(
    recordOf(readJson(path.join(configRoot, 'plugins', 'installed_plugins.json')))?.plugins,
  );
  if (installed === null) return [];
  return [...enabled].sort().flatMap((key) => {
    const installPath = installPathFor(installed[key], directory);
    return installPath === null ? [] : [{ prefix: prefixOf(key, installPath), installPath }];
  });
}
