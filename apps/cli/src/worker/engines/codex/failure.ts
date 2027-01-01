import { stoppedWithError } from '../../failure-note.js';
import type { FailureReasonInput } from '../engine.js';
import { CODEX_PROGRAM } from './program.js';

const KIND_PREFIX = /^[a-z][A-Za-z0-9]*: /;

export function codexFailureReason({ machine, result, exitCode }: FailureReasonInput): string {
  if (result === null) {
    return `\`${CODEX_PROGRAM}\` exited on ${machine} before it finished (exit ${exitCode ?? 'killed'}).`;
  }
  return stoppedWithError(machine, result.text.replace(KIND_PREFIX, ''));
}
