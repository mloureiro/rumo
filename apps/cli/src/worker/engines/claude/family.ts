import type { EngineFamily } from '../engine.js';
import { createClaudeEngine } from './engine.js';
import { loadEndpointProfile } from './profiles.js';

export const claudeFamily: EngineFamily = {
  id: 'claude',
  select(option, host) {
    return option === null
      ? createClaudeEngine(host)
      : createClaudeEngine(host, loadEndpointProfile(host.configDir, option));
  },
};
