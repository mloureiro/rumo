import type { WireTranscriptRun } from '@rumo/contract';

import { failureOf } from '../../tasks/failure.js';
import { parseTime } from '../../time/format.js';
import { eventKindOf } from './server-event-model.js';
import type { ThreadEntry } from './task-model.js';

type Run = Pick<WireTranscriptRun, 'id' | 'startedAt' | 'lastEventAt'>;

const timeOf = ({ note }: ThreadEntry): number => parseTime(note.createdAt) ?? 0;

const failureIn = ({ note, body }: ThreadEntry): string | null => {
  if (body === null) return null;
  if (note.author === 'system' && eventKindOf(note.author, body, note.kind) !== 'failure')
    return null;
  return failureOf(note, 'needs-me', body)?.sentence ?? null;
};

const queuesAnotherRun = ({ note, body }: ThreadEntry): boolean => {
  if (note.author !== 'server' || body === null) return false;
  const kind = eventKindOf(note.author, body);
  return kind === 'rerun' || (typeof kind === 'object' && kind.moved === 'running');
};

export function runFailuresOf(
  thread: readonly ThreadEntry[],
  runs: readonly Run[],
): ReadonlyMap<string, string> {
  const failures = new Map<string, string>();
  for (const [index, entry] of thread.entries()) {
    const sentence = failureIn(entry);
    if (sentence === null) continue;
    const run = runs.findLast((each) => (parseTime(each.startedAt) ?? Infinity) <= timeOf(entry));
    if (run === undefined) continue;
    const ended = parseTime(run.lastEventAt) ?? 0;
    const later = thread
      .slice(0, index)
      .some((before) => queuesAnotherRun(before) && timeOf(before) > ended);
    if (!later) failures.set(run.id, sentence);
  }
  return failures;
}
