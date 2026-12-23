import type { TaskStatus, UiTaskListItem } from '@rumo/contract';

// The text the CLI worker writes when the owner stops a run: it arrives like a failure report and is not one.
export const STOPPED_BY_OWNER = 'Stopped by you.';

export interface Failure {
  readonly summary: string;
  readonly full: string;
}

const firstSentence = (text: string): string => {
  const line = text.split('\n')[0] ?? '';
  return /^.*?[.!?](?=\s|$)/.exec(line)?.[0] ?? line;
};

export function failureOf(
  lastNote: Pick<NonNullable<UiTaskListItem['lastNote']>, 'author' | 'kind'> | null,
  status: TaskStatus,
  preview: string | null,
): Failure | null {
  if (status !== 'needs-me' || lastNote?.author !== 'system' || lastNote.kind !== 'event') {
    return null;
  }
  const full = preview?.trim() ?? '';
  if (full === '' || full === STOPPED_BY_OWNER) return null;
  return { summary: firstSentence(full).replaceAll('`', ''), full };
}
