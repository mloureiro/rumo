import type { TaskStatus, UiThreadNote } from '@rumo/contract';

const STOPPED_BY_YOU = 'Stopped by you.';
const TAKEN_BACK = /^Taken back from (.+?): /u;

export type FailureNote = Pick<UiThreadNote, 'author' | 'kind' | 'by'>;

export interface RunFailure {
  readonly reason: string;
  readonly text: string;
  readonly machine: string | null;
}

const firstParagraph = (text: string): string => (text.split(/\n\s*\n/u)[0] ?? '').trim();

export function failureOf(
  note: FailureNote,
  status: TaskStatus,
  text: string | null,
): RunFailure | null {
  if (status !== 'needs-me' || note.kind !== 'event' || text === null) return null;
  const takenBack = note.author === 'server' ? TAKEN_BACK.exec(text) : null;
  if (takenBack !== null) {
    return { reason: firstParagraph(text), text, machine: takenBack[1] ?? null };
  }
  if (note.author === 'system' && text.trim() !== STOPPED_BY_YOU) {
    return { reason: firstParagraph(text), text, machine: note.by ?? null };
  }
  return null;
}
