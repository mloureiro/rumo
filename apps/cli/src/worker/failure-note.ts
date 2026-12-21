import path from 'node:path';

const FIRST_LINE_MAX = 300;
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

export interface FailureInput {
  readonly machine: string;
  readonly logPath: string;
  readonly homedir: string;
  readonly result: { readonly text: string } | null;
  readonly exitCode: number | null;
}

export function homeRelative(file: string, homedir: string): string {
  const relative = path.relative(homedir, file);
  return relative === '' || relative.startsWith('..') || path.isAbsolute(relative)
    ? file
    : `~/${relative.split(path.sep).join('/')}`;
}

function firstLine(text: string): string {
  const line = text.split('\n').find((candidate) => candidate.trim() !== '') ?? '';
  const trimmed = line.trim();
  return trimmed.length > FIRST_LINE_MAX ? `${trimmed.slice(0, FIRST_LINE_MAX)}…` : trimmed;
}

function whereTheDetailsAre(machine: string, logPath: string, homedir: string): string {
  return `The full log is in the Transcript and on ${machine} at ${homeRelative(logPath, homedir)}.`;
}

function reasonOf(input: FailureInput): string {
  const { machine, result, exitCode } = input;
  const cause = result === null ? undefined : CAUSES.find((c) => c.test.test(result.text));
  if (result !== null && cause !== undefined) return cause.sentence(machine, result.text);

  const line = result === null ? '' : firstLine(result.text).replace(/\.+$/, '');
  if (result !== null && line !== '') {
    return `The agent stopped with an error on ${machine}: ${line}.`;
  }
  if (result !== null) return `The agent stopped with an error on ${machine}.`;

  return `\`claude\` exited on ${machine} before it finished (exit ${exitCode ?? 'killed'}).`;
}

export function failureNote(input: FailureInput): string {
  return `${reasonOf(input)}\n\n${whereTheDetailsAre(input.machine, input.logPath, input.homedir)}`;
}

export function staleNote(input: {
  readonly reason: string;
  readonly machine: string;
  readonly logPath: string;
  readonly homedir: string;
}): string {
  return `${input.reason}\n\n${whereTheDetailsAre(input.machine, input.logPath, input.homedir)}`;
}
