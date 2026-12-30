import { isoTime, storedMachineName, WORKER_STOP_REASONS } from '@rumo/contract';
import { z } from 'zod';

import type { Clock } from '../../clock.js';

export const WORKER_REPORT_LASTS_MS = 150_000;

export const workerReportSchema = z.strictObject({
  owner: z.string().min(1).max(256),
  machine: storedMachineName,
  stopped: z.strictObject({ reason: z.enum(WORKER_STOP_REASONS), since: isoTime }).nullable(),
});
export type WorkerReportBody = z.infer<typeof workerReportSchema>;

export type StoppedWorker = NonNullable<WorkerReportBody['stopped']> & {
  owner: string;
  name: string;
};

export interface WorkerReport {
  /** True when the report changes what `stopped` answers. */
  take(report: WorkerReportBody): boolean;
  stopped(): StoppedWorker | null;
}

export const createWorkerReport = (clock: Clock): WorkerReport => {
  let last: { report: WorkerReportBody; at: number } | null = null;
  const stopped = (): StoppedWorker | null => {
    if (last === null || clock.now().getTime() - last.at >= WORKER_REPORT_LASTS_MS) return null;
    const { owner, machine, stopped: stop } = last.report;
    return stop === null ? null : { owner, name: machine, ...stop };
  };
  return {
    stopped,
    take: (report) => {
      const before = JSON.stringify(stopped());
      last = { report, at: clock.now().getTime() };
      return JSON.stringify(stopped()) !== before;
    },
  };
};
