import path from 'node:path';

import type { EngineHost, SkillRoots } from '../engine.js';

export function claudeSkillRoots(rt: Pick<EngineHost['rt'], 'env' | 'homedir'>): SkillRoots {
  const configured = rt.env.CLAUDE_CONFIG_DIR;
  return {
    user:
      configured !== undefined && configured !== '' ? configured : path.join(rt.homedir, '.claude'),
    project: (directory) => path.join(directory, '.claude'),
  };
}
