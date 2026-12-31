import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import {
  USAGE_WINDOWS,
  readStoredUsage,
  type StoredUsage,
  type UsageWindow,
} from '../dispatch/usage.js';
import type { UsageStore } from './engines/engine.js';

export interface WindowReading {
  readonly utilization: number;
  readonly resetsAt: Date;
}

export type RateLimitReading = Partial<Record<UsageWindow, WindowReading>>;

export function sameReading(a: RateLimitReading, b: RateLimitReading): boolean {
  return USAGE_WINDOWS.every((window) => {
    const x = a[window];
    const y = b[window];
    if (x === undefined || y === undefined) return x === y;
    return x.utilization === y.utilization && x.resetsAt.getTime() === y.resetsAt.getTime();
  });
}

export function fileUsageStore(file: string): UsageStore {
  return {
    read: () => readStoredUsage(file),
    record(reading, seenAt) {
      const merged: { -readonly [K in UsageWindow]?: StoredUsage[K] } = {
        ...readStoredUsage(file),
      };
      for (const window of USAGE_WINDOWS) {
        const found = reading[window];
        if (found !== undefined) {
          merged[window] = {
            utilization: found.utilization,
            resetsAt: found.resetsAt.toISOString(),
            seenAt: seenAt.toISOString(),
          };
        }
      }
      mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      const temporary = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
      try {
        writeFileSync(temporary, `${JSON.stringify(merged)}\n`, { mode: 0o600 });
        renameSync(temporary, file);
      } catch (error) {
        rmSync(temporary, { force: true });
        throw error;
      }
    },
  };
}
