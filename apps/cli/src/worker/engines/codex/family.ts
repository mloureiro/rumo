import { CliError } from '../../../errors.js';
import type { EngineFamily } from '../engine.js';
import { createCodexEngine } from './engine.js';

export const codexFamily: EngineFamily = {
  id: 'codex',
  select(option, host) {
    if (option !== null) throw new CliError(`Codex has no profiles: codex:${option}`);
    return createCodexEngine(host);
  },
};
