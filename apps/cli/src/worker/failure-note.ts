import path from 'node:path';

import type { Engine } from './engines/engine.js';

const FIRST_LINE_MAX = 300;

export interface FailureInput {
  readonly machine: string;
  readonly logPath: string;
  readonly homedir: string;
  readonly result: { readonly text: string } | null;
  readonly exitCode: number | null;
  readonly reason: Engine['failureReason'];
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

export function stoppedWithError(machine: string, text: string): string {
  const line = firstLine(text).replace(/\.+$/, '');
  return line === ''
    ? `The agent stopped with an error on ${machine}.`
    : `The agent stopped with an error on ${machine}: ${line}.`;
}

export function failureNote(input: FailureInput): string {
  const { machine, result, exitCode } = input;
  return `${input.reason({ machine, result, exitCode })}\n\n${whereTheDetailsAre(machine, input.logPath, input.homedir)}`;
}

export function staleNote(input: {
  readonly reason: string;
  readonly machine: string;
  readonly logPath: string;
  readonly homedir: string;
}): string {
  return `${input.reason}\n\n${whereTheDetailsAre(input.machine, input.logPath, input.homedir)}`;
}
