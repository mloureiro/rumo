import type { EngineHost, EngineProbe } from '../engine.js';
import { CLAUDE_PROGRAM } from './program.js';

const PROBE_TIMEOUT_MS = 10_000;
const PROBE_MAX_BYTES = 64 * 1024;
const VERSION = /\d+\.\d+\.\d+\S*/;

export async function probeClaude(exec: EngineHost['rt']['exec']): Promise<EngineProbe> {
  try {
    const result = await exec(CLAUDE_PROGRAM, ['--version'], {
      timeoutMs: PROBE_TIMEOUT_MS,
      maxBytes: PROBE_MAX_BYTES,
    });
    if (result.code !== 0) return { installed: false, version: null };
    return { installed: true, version: VERSION.exec(result.stdout)?.[0] ?? null };
  } catch {
    return { installed: false, version: null };
  }
}
