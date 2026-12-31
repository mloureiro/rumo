import { CliError } from '../../../errors.js';
import type { EngineFamily } from '../engine.js';
import { createClaudeEngine } from './engine.js';

export const claudeFamily: EngineFamily = {
  id: 'claude',
  select(option, host) {
    if (option !== null) throw new CliError(`endpoint profile ${option} is not on this machine`);
    return createClaudeEngine(host);
  },
};
