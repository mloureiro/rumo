import { stoppedWithError } from '../../failure-note.js';
import type { FailureReasonInput } from '../engine.js';
import { CODEX_PROGRAM } from './program.js';

const KIND_PREFIX = /^([a-z][A-Za-z0-9]*): /;
const QUOTED_MODEL = /["'`]([^"'`\s]+)["'`]/;

function modelNote(machine: string, message: string): string {
  const model = QUOTED_MODEL.exec(message)?.[1];
  return `Codex does not offer ${model === undefined ? 'that model' : `the model ${model}`} on ${machine}. Pick another model, then Retry.`;
}

export function codexFailureReason({ machine, result, exitCode }: FailureReasonInput): string {
  if (result === null) {
    return `\`${CODEX_PROGRAM}\` exited on ${machine} before it finished (exit ${exitCode ?? 'killed'}).`;
  }
  const kind = KIND_PREFIX.exec(result.text)?.[1];
  const message = result.text.replace(KIND_PREFIX, '');
  if (kind === 'unauthorized') {
    return `The \`codex\` login on ${machine} has expired or is missing. Run \`codex login\` on ${machine}, then Retry.`;
  }
  if (kind === 'usageLimitExceeded') {
    return `Codex's usage limit on ${machine} is reached. Retry once it resets.`;
  }
  if (kind === 'modelNotFound') return modelNote(machine, message);
  return stoppedWithError(machine, message);
}
