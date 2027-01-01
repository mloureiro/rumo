import type { ServerNotification } from '../../src/worker/engines/codex/protocol/ServerNotification.ts';
import type { ThreadItem } from '../../src/worker/engines/codex/protocol/v2/ThreadItem.ts';
import type { FakeMessage } from './fake-codex.ts';
import { ORDINAL } from './fake-codex.ts';

export const THREAD = '55555555-5555-4555-8555-555555555555';
export const TURN = `turn-${ORDINAL}`;

export function notification(method: string, params: Record<string, unknown>): ServerNotification {
  return { method, params } as ServerNotification;
}

export function item(fields: Record<string, unknown>): ThreadItem {
  return fields as ThreadItem;
}

export function message(method: string, params: Record<string, unknown>): FakeMessage {
  return { notification: notification(method, params) };
}

export function turnStarted(): FakeMessage {
  return message('turn/started', { threadId: THREAD, turn: { id: TURN, status: 'inProgress' } });
}

export function turnCompleted(
  status: 'completed' | 'failed' | 'interrupted',
  error: Record<string, unknown> | null = null,
): FakeMessage {
  return message('turn/completed', {
    threadId: THREAD,
    turn: { id: TURN, status, error, items: [] },
  });
}

export function itemStarted(fields: Record<string, unknown>): FakeMessage {
  return message('item/started', { threadId: THREAD, turnId: TURN, item: fields });
}

export function itemCompleted(fields: Record<string, unknown>): FakeMessage {
  return message('item/completed', { threadId: THREAD, turnId: TURN, item: fields });
}

export const commandStarted = (id: string, command: string): Record<string, unknown> => ({
  type: 'commandExecution',
  id,
  command,
  cwd: '/work',
  status: 'inProgress',
  aggregatedOutput: null,
  exitCode: null,
});

export const commandCompleted = (
  id: string,
  command: string,
  output: string,
  exitCode = 0,
  status = 'completed',
): Record<string, unknown> => ({
  type: 'commandExecution',
  id,
  command,
  cwd: '/work',
  status,
  aggregatedOutput: output,
  exitCode,
});

export const fileChange = (id: string, status: string): Record<string, unknown> => ({
  type: 'fileChange',
  id,
  status,
  changes: [
    { path: 'src/a.ts', kind: { type: 'update', move_path: null }, diff: '' },
    { path: 'src/b.ts', kind: { type: 'add' }, diff: '' },
  ],
});

export const agentMessage = (id: string, text: string): Record<string, unknown> => ({
  type: 'agentMessage',
  id,
  text,
});
