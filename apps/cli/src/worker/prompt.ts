import type { OpenNote } from '../commands/tasks/open.js';
import { WAKE_MARKER, WATCH_MARKER } from '../watch/wake.js';

export const CONTINUE_PROMPT = 'Continue where you left off.';

export interface Handed {
  readonly text: string;
  readonly noteIds: readonly string[];
  readonly boardNoteIds: readonly string[];
  readonly unreadable: boolean;
}

function sinceAgent(notes: readonly OpenNote[]): OpenNote[] {
  const last = notes.map((note) => note.author).lastIndexOf('agent');
  return notes.slice(last + 1);
}

function isOwnerWords(note: OpenNote): boolean {
  return note.author === 'user' && (note.kind === 'comment' || note.kind === 'answer');
}

function isBoardNote(note: OpenNote): boolean {
  return (
    note.author === 'system' &&
    note.text !== null &&
    (note.text.startsWith(WAKE_MARKER) || note.text.startsWith(WATCH_MARKER))
  );
}

function ownerText(note: OpenNote): string {
  const body = (note.text ?? '').trim();
  if (body === '') return '';
  return note.kind === 'answer' ? `Answers:\n${body}` : body;
}

function paragraphs(notes: readonly OpenNote[]): string[] {
  return notes.map(ownerText).filter((text) => text !== '');
}

export function resumePrompt(taskId: string, notes: readonly OpenNote[]): Handed {
  const since = sinceAgent(notes);
  const board = since.filter(isBoardNote);
  const words = since.filter((note) => isOwnerWords(note) && note.deliveredAt === null);
  const unreadable = words.some((note) => note.unreadable);
  if (board.length === 0 && words.length === 0) {
    return { text: CONTINUE_PROMPT, noteIds: [], boardNoteIds: [], unreadable };
  }
  const boardText = board.map((note) => (note.text ?? '').trim());
  const owner = paragraphs(words);
  const lastAgent = notes.findLast((note) => note.author === 'agent');
  const dismissed = lastAgent?.kind === 'question' && !words.some((note) => note.kind === 'answer');
  const lead = dismissed
    ? `The user dismissed your questions on task ${taskId} without answering them, and replied:`
    : `The user replied on task ${taskId}:`;
  const parts =
    words.length === 0 ? boardText : [...boardText, lead, ...owner, 'Continue the task with this.'];
  return {
    text: parts.join('\n\n'),
    noteIds: words.map((note) => note.id),
    boardNoteIds: board.map((note) => note.id),
    unreadable,
  };
}

export function freshPrompt(taskId: string, input: string, notes: readonly OpenNote[]): Handed {
  const words = sinceAgent(notes).filter(isOwnerWords);
  const earlier = notes.some((note) => note.author === 'agent');
  const unreadable = words.some((note) => note.unreadable);
  if (words.length === 0 && !earlier) {
    return { text: input, noteIds: [], boardNoteIds: [], unreadable };
  }
  const parts = [input];
  if (words.length > 0) {
    parts.push(`The user wrote on task ${taskId} since its last run:`, ...paragraphs(words));
  }
  if (earlier) {
    parts.push(`Earlier notes are on the thread: run \`rumo show ${taskId}\` to read them.`);
  }
  return {
    text: parts.join('\n\n'),
    noteIds: words.map((note) => note.id),
    boardNoteIds: [],
    unreadable,
  };
}
