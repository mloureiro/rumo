import type { EngineHost, EngineProbe } from '../engine.js';
import { CODEX_MINIMUM, CODEX_PINNED, CODEX_PROGRAM } from './program.js';

const PROBE_TIMEOUT_MS = 10_000;
const PROBE_MAX_BYTES = 64 * 1024;
const VERSION = /\d+\.\d+\.\d+\S*/;

export interface VersionRange {
  readonly supported: boolean;
  readonly problem: string | null;
  readonly newerThanTested: boolean;
}

export async function probeCodex(exec: EngineHost['rt']['exec']): Promise<EngineProbe> {
  try {
    const result = await exec(CODEX_PROGRAM, ['--version'], {
      timeoutMs: PROBE_TIMEOUT_MS,
      maxBytes: PROBE_MAX_BYTES,
    });
    if (result.code !== 0) return { installed: false, version: null };
    return { installed: true, version: VERSION.exec(result.stdout)?.[0] ?? null };
  } catch {
    return { installed: false, version: null };
  }
}

function parts(version: string): [number, number, number] | null {
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(version);
  return match === null ? null : [Number(match[1]), Number(match[2]), Number(match[3])];
}

function compare(a: readonly number[], b: readonly number[]): number {
  for (let index = 0; index < 3; index += 1) {
    const difference = (a[index] ?? 0) - (b[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

export function probeRange(version: string | null): VersionRange {
  const found = version === null ? null : parts(version);
  if (found === null) {
    return {
      supported: false,
      problem: 'its version could not be read',
      newerThanTested: false,
    };
  }
  const minimum = parts(CODEX_MINIMUM) ?? [0, 0, 0];
  if (compare(found, minimum) < 0) {
    return {
      supported: false,
      problem: `${version ?? ''} is older than ${CODEX_MINIMUM}, the oldest this CLI supports`,
      newerThanTested: false,
    };
  }
  const pinned = parts(CODEX_PINNED) ?? [0, 0, 0];
  return {
    supported: true,
    problem: null,
    newerThanTested: found[0] > pinned[0] || (found[0] === pinned[0] && found[1] > pinned[1]),
  };
}
