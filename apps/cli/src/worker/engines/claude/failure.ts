import { stoppedWithError } from '../../failure-note.js';
import type { FailureReasonInput } from '../engine.js';

const RESET_CLAUSE = /resets?\s+(?:at|in)\b[^\n.]*/i;

interface Cause {
  readonly test: RegExp;
  readonly sentence: (machine: string, text: string) => string;
}

const CAUSES: readonly Cause[] = [
  {
    test: /failed to authenticate|oauth (?:session|token).*(?:expired|invalid)|not logged in|invalid api key|please run \/login|authentication_error/i,
    sentence: (machine) =>
      `The \`claude\` login on ${machine} has expired or is missing. Run \`claude auth login\` on ${machine}, then Retry.`,
  },
  {
    test: /usage limit|rate limit|limit reached|resets? (?:at|in)/i,
    sentence: (machine, text) => {
      const reset = RESET_CLAUSE.exec(text)?.[0].trim();
      return reset === undefined
        ? `Claude's usage limit on ${machine} is reached. Retry once it resets.`
        : `Claude's usage limit on ${machine} is reached. Retry once it resets (${reset}).`;
    },
  },
];

export function claudeFailureReason({ machine, result, exitCode }: FailureReasonInput): string {
  if (result === null) {
    return `\`claude\` exited on ${machine} before it finished (exit ${exitCode ?? 'killed'}).`;
  }
  const cause = CAUSES.find((candidate) => candidate.test.test(result.text));
  return cause === undefined
    ? stoppedWithError(machine, result.text)
    : cause.sentence(machine, result.text);
}
