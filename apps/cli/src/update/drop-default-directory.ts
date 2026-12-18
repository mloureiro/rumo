import { existsSync } from 'node:fs';

import { configObject, configPath, editConfig, readConfigDocument } from '../config/file.js';
import { isRecord } from '../domain/values.js';
import type { ProfileDirs } from '../profile/paths.js';

function dropped(config: Record<string, unknown>): (string | number)[][] {
  const paths: (string | number)[][] = [];
  if ('defaultCwd' in config) paths.push(['defaultCwd']);
  if (isRecord(config.lanes)) {
    for (const [name, lane] of Object.entries(config.lanes)) {
      if (isRecord(lane) && 'cwd' in lane) paths.push(['lanes', name, 'cwd']);
    }
  }
  if (Array.isArray(config.dirs)) {
    for (const [index, entry] of config.dirs.entries()) {
      if (isRecord(entry) && 'default' in entry) paths.push(['dirs', index, 'default']);
    }
  }
  return paths;
}

export function dropDefaultDirectory(dirs: ProfileDirs): void {
  if (!existsSync(configPath(dirs.config))) return;
  const paths = dropped(configObject(readConfigDocument(dirs.config)));
  if (paths.length === 0) return;
  editConfig(dirs.config, (document) => {
    for (const target of paths) document.deleteIn(target);
  });
}
