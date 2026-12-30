import type { WorkerStopReason } from '@rumo/contract';

export interface WorkerStop {
  readonly reason: WorkerStopReason;
  readonly since: number | null;
}

export type ReportedStop = WorkerStop | null | undefined;

const WHY: Readonly<Record<WorkerStopReason, string>> = {
  keychain: 'it waits for Keychain access on that Mac',
  credentials: 'its credentials command fails',
  crash: 'it exits when it starts',
  setup: 'it could not be set up',
};

export const awayWord = (stop: ReportedStop | boolean): 'stopped' | 'offline' =>
  stop ? 'stopped' : 'offline';

export const stoppedSentence = (machine: string, stop: WorkerStop): string =>
  `${machine} is stopped: ${WHY[stop.reason]}.`;

export const stoppedWaitsSentence = (machine: string, stop: WorkerStop): string =>
  `${stoppedSentence(machine, stop)} This task waits for it.`;

export const stoppedNotRunningSentence = (machine: string, stop: WorkerStop): string =>
  `${stoppedSentence(machine, stop)} This task is not running.`;

export const stoppedNoticeSentence = (machine: string, stop: WorkerStop): string =>
  `${stoppedSentence(machine, stop)} ${
    stop.reason === 'keychain'
      ? 'Choose Always Allow in the dialog there. If no dialog is open, choose Restart worker in the Rumo Server menu-bar menu.'
      : 'Rumo Server keeps trying.'
  }`;

export const stoppedPageSentence = (machine: string, stop: WorkerStop): string =>
  `${stoppedSentence(machine, stop)} Tasks that run there wait until it is back.`;
