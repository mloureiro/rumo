import type { TaskStatus, UiThreadNote } from '@rumo/contract';

// The text the CLI worker writes when the owner stops a run: it arrives like a failure report and is not one.
export const STOPPED_BY_OWNER = 'Stopped by you.';

const TAKEN_BACK = /^Taken back from (.+?): /u;

const WAKE_TEXT = /^rumo: (?:watch |wait over:)/u;

export const isWakeText = (text: string): boolean => WAKE_TEXT.test(text);

export type FailureNote = Pick<UiThreadNote, 'author' | 'kind'> &
  Partial<Pick<UiThreadNote, 'by' | 'createdAt'>>;

export interface Failure {
  readonly sentence: string;
  readonly full: string;
  readonly machine: string | null;
  readonly at: string | null;
}

const headOf = (text: string): string => {
  const line = text.split('\n')[0] ?? '';
  return /^.*?[.!?](?=\s|$)/u.exec(line)?.[0] ?? line;
};

export const firstSentence = (text: string): string => headOf(text).replaceAll('`', '');

export const restOfNote = (text: string): string => text.slice(headOf(text).length).trim();

export function failureOf(
  note: FailureNote | null,
  status: TaskStatus,
  text: string | null,
): Failure | null {
  if (status !== 'needs-me' || note === null || note.kind !== 'event') return null;
  const full = text?.trim() ?? '';
  if (full === '') return null;
  const failure = { sentence: firstSentence(full), full, at: note.createdAt ?? null };
  const takenBack = note.author === 'server' ? TAKEN_BACK.exec(full) : null;
  if (takenBack !== null) return { ...failure, machine: takenBack[1] ?? null };
  if (note.author === 'system' && full !== STOPPED_BY_OWNER && !isWakeText(full)) {
    return { ...failure, machine: note.by ?? null };
  }
  return null;
}
