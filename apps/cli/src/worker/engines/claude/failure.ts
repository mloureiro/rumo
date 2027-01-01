import { stoppedWithError } from '../../failure-note.js';
import type { FailureReasonInput } from '../engine.js';
import type { EndpointProfile } from './profiles.js';

const RESET_CLAUSE = /resets?\s+(?:at|in)\b[^\n.]*/i;

interface Cause {
  readonly test: RegExp;
  readonly sentence: (machine: string, text: string) => string;
}

const AUTH_PATTERN =
  /failed to authenticate|oauth (?:session|token).*(?:expired|invalid)|not logged in|invalid api key|please run \/login|authentication_error/i;
const RATE_LIMIT_PATTERN = /usage limit|rate limit|limit reached|resets? (?:at|in)/i;
const PROFILE_AUTH_PATTERN = /\b401\b|invalid_authentication_error|unauthorized/i;
const PROFILE_QUOTA_PATTERN = /exceeded_current_quota_error/i;
const PROFILE_REFUSED_PATTERN = /rate_limit_reached_error|engine_overloaded_error/i;

const CAUSES: readonly Cause[] = [
  {
    test: AUTH_PATTERN,
    sentence: (machine) =>
      `The \`claude\` login on ${machine} has expired or is missing. Run \`claude auth login\` on ${machine}, then Retry.`,
  },
  {
    test: RATE_LIMIT_PATTERN,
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

export function profileFailureReason(
  profile: EndpointProfile,
): (input: FailureReasonInput) => string {
  const named = `endpoint profile ${profile.name} (${profile.baseUrl})`;
  return ({ machine, result, exitCode }) => {
    if (result === null) {
      return `\`claude\` exited on ${machine} before it finished, running on ${named} (exit ${exitCode ?? 'killed'}).`;
    }
    const { text } = result;
    if (AUTH_PATTERN.test(text) || PROFILE_AUTH_PATTERN.test(text)) {
      return `The key of ${named} was refused on ${machine}. Run \`rumo engines profile add ${profile.name} --replace\` on ${machine} with a valid key, then Retry.`;
    }
    if (PROFILE_QUOTA_PATTERN.test(text)) {
      return `The balance of ${named} is used up. Top it up at the provider, then Retry.`;
    }
    const refused = PROFILE_REFUSED_PATTERN.exec(text)?.[0];
    if (refused !== undefined || RATE_LIMIT_PATTERN.test(text)) {
      return `${named.charAt(0).toUpperCase()}${named.slice(1)} refused the request on ${machine}: ${refused ?? 'rate limited'}. Retry later.`;
    }
    return stoppedWithError(machine, text);
  };
}
