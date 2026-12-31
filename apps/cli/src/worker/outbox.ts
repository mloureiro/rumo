import { readFileSync, readdirSync, rmSync, rmdirSync, statSync } from 'node:fs';
import path from 'node:path';

import { noteId, taskId } from '@rumo/contract';

import { writeSecretFile } from '../profile/files.js';

export interface SealedText {
  readonly body: string;
  readonly preview: string;
}

export interface KeptNote extends SealedText {
  readonly kind: 'note';
  readonly at: string;
  readonly noteId: string;
  readonly author: 'agent' | 'system';
  readonly suggestion?: string;
}

export type KeptEnd = {
  readonly kind: 'end';
  readonly at: string;
  readonly run?: string;
} & (
  | { readonly how: 'fail' | 'pause' | 'stopped'; readonly report: SealedText }
  | { readonly how: 'finish'; readonly notDone?: SealedText & { readonly noteId: string } }
);

export type Kept = KeptNote | KeptEnd;

export interface KeptEntry {
  readonly file: string | null;
  readonly message: Kept;
}

export interface Outbox {
  add(task: string, message: Kept): void;
  list(task: string): KeptEntry[];
  remove(entry: KeptEntry): void;
  tasks(): string[];
  hasEnd(task: string, run?: string): boolean;
  expire(task: string, before: number): boolean;
}

export type RunOutbox = Pick<Outbox, 'add' | 'list' | 'remove'>;

const ENTRY_NAME = /^\d+\.json$/;
const SEQUENCE_DIGITS = 6;

function isSealed(value: unknown): value is SealedText {
  const text = value as Partial<SealedText> | null | undefined;
  return typeof text?.body === 'string' && typeof text.preview === 'string';
}

function isKept(value: unknown): value is Kept {
  if (value === null || typeof value !== 'object') return false;
  const kept = value as Record<string, unknown>;
  if (typeof kept.at !== 'string') return false;
  if (kept.kind === 'note') {
    return (
      isSealed(kept) &&
      noteId.safeParse(kept.noteId).success &&
      (kept.author === 'agent' || kept.author === 'system')
    );
  }
  if (kept.kind !== 'end') return false;
  if (kept.how === 'finish') {
    const notDone = kept.notDone as { noteId?: unknown } | undefined;
    return notDone === undefined || (isSealed(notDone) && noteId.safeParse(notDone.noteId).success);
  }
  return (
    (kept.how === 'fail' || kept.how === 'pause' || kept.how === 'stopped') && isSealed(kept.report)
  );
}

function readKept(file: string): Kept | null {
  try {
    const message: unknown = JSON.parse(readFileSync(file, 'utf8'));
    return isKept(message) ? message : null;
  } catch {
    return null;
  }
}

function keptSince(file: string): number {
  const at = Date.parse(readKept(file)?.at ?? '');
  return Number.isNaN(at) ? statSync(file).mtimeMs : at;
}

function namesIn(directory: string): string[] {
  try {
    return readdirSync(directory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

function entryNames(directory: string): string[] {
  return namesIn(directory)
    .filter((name) => ENTRY_NAME.test(name))
    .sort((a, b) => Number.parseInt(a, 10) - Number.parseInt(b, 10));
}

export function createOutbox(stateDir: string): Outbox {
  const root = path.join(stateDir, 'outbox');
  const folderOf = (task: string): string => path.join(root, taskId.parse(task));

  const list = (task: string): KeptEntry[] => {
    const folder = folderOf(task);
    return entryNames(folder).flatMap((name) => {
      const file = path.join(folder, name);
      const message = readKept(file);
      return message === null ? [] : [{ file, message }];
    });
  };

  const drop = (file: string): void => {
    rmSync(file, { force: true });
    try {
      rmdirSync(path.dirname(file));
    } catch {
      // Other messages of the task are still in the folder.
    }
  };
  const remove = (entry: KeptEntry): void => {
    if (entry.file !== null) drop(entry.file);
  };

  const folders = (): string[] =>
    namesIn(root)
      .filter((name) => taskId.safeParse(name).success)
      .sort();

  return {
    add(task, message) {
      const folder = folderOf(task);
      const replaced =
        message.kind === 'end'
          ? list(task).filter(
              (entry) => entry.message.kind === 'end' && entry.message.run === message.run,
            )
          : [];
      const last = entryNames(folder).at(-1);
      const next = last === undefined ? 1 : Number.parseInt(last, 10) + 1;
      writeSecretFile(
        path.join(folder, `${String(next).padStart(SEQUENCE_DIGITS, '0')}.json`),
        `${JSON.stringify(message)}\n`,
      );
      for (const entry of replaced) remove(entry);
    },
    list,
    remove,
    tasks: folders,
    hasEnd: (task, run) =>
      list(task).some(
        ({ message }) => message.kind === 'end' && (run === undefined || message.run === run),
      ),
    expire: (task, before) => {
      const folder = folderOf(task);
      const old = namesIn(folder).filter((name) => {
        const file = path.join(folder, name);
        return (ENTRY_NAME.test(name) ? keptSince(file) : statSync(file).mtimeMs) < before;
      });
      for (const name of old) drop(path.join(folder, name));
      return old.length > 0;
    },
  };
}

export function createRunOutbox(outbox: Outbox, log: (line: string) => void): RunOutbox {
  let onDisk = true;
  const held: { readonly task: string; readonly entry: KeptEntry }[] = [];

  const filesOf = (task: string): KeptEntry[] => {
    try {
      return outbox.list(task);
    } catch {
      return [];
    }
  };

  return {
    add(task, message) {
      if (onDisk) {
        try {
          outbox.add(task, message);
          return;
        } catch (error) {
          onDisk = false;
          const why = error instanceof Error ? error.message : String(error);
          log(`WARN the message could not be kept on disk, it is sent from memory: ${why}`);
        }
      }
      held.push({ task, entry: { file: null, message } });
    },
    list: (task) => [
      ...filesOf(task),
      ...held.filter((one) => one.task === task).map((one) => one.entry),
    ],
    remove(entry) {
      const at = held.findIndex((one) => one.entry === entry);
      if (at >= 0) held.splice(at, 1);
      else outbox.remove(entry);
    },
  };
}
