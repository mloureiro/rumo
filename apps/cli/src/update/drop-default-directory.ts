import { existsSync } from 'node:fs';

import { configObject, configPath, editConfig } from '../config/file.js';
import { isRecord } from '../domain/values.js';
import type { ProfileDirs } from '../profile/paths.js';

export function dropDefaultDirectory(dirs: ProfileDirs): void {
  if (!existsSync(configPath(dirs.config))) return;
  editConfig(dirs.config, (document) => {
    const config = configObject(document);
    document.delete('defaultCwd');
    if (isRecord(config.lanes)) {
      for (const name of Object.keys(config.lanes)) document.deleteIn(['lanes', name, 'cwd']);
    }
    if (Array.isArray(config.dirs)) {
      for (const index of config.dirs.keys()) document.deleteIn(['dirs', index, 'default']);
    }
  });
}
