import { readFileSync } from 'node:fs';
import path from 'node:path';

import { isRecord } from '../domain/values.js';
import { SECRET_MODE, writeAtomic } from '../profile/files.js';
import type { StreamLine } from './stream.js';

const EXTENDED_SUFFIX = /\[1m\]$/i;

interface StoredWindow {
  readonly window: number;
  readonly seenAt: string;
}

function isWindow(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

export function contextWindowsFile(stateDir: string): string {
  return path.join(stateDir, 'context-windows.json');
}

export function runModel(initModel: string | null, messageModel: string | null): string | null {
  if (messageModel === null) return initModel;
  const extended =
    initModel !== null &&
    EXTENDED_SUFFIX.test(initModel) &&
    initModel.replace(EXTENDED_SUFFIX, '') === messageModel;
  return extended ? initModel : messageModel;
}

export function reportedWindows(event: StreamLine): ReadonlyMap<string, number> {
  const reported = new Map<string, number>();
  if (event.type !== 'result' || !isRecord(event.modelUsage)) return reported;
  for (const [model, usage] of Object.entries(event.modelUsage)) {
    if (isRecord(usage) && isWindow(usage.contextWindow)) reported.set(model, usage.contextWindow);
  }
  return reported;
}

function readWindows(stateDir: string): Map<string, StoredWindow> {
  const windows = new Map<string, StoredWindow>();
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(contextWindowsFile(stateDir), 'utf8'));
  } catch {
    return windows;
  }
  if (!isRecord(parsed)) return windows;
  for (const [model, entry] of Object.entries(parsed)) {
    if (isRecord(entry) && isWindow(entry.window) && typeof entry.seenAt === 'string') {
      windows.set(model, { window: entry.window, seenAt: entry.seenAt });
    }
  }
  return windows;
}

export function recordContextWindows(
  stateDir: string,
  reported: ReadonlyMap<string, number>,
  model: string | null,
  seenAt: Date,
): void {
  if (reported.size === 0) return;
  const windows = readWindows(stateDir);
  const at = seenAt.toISOString();
  for (const [name, window] of reported) windows.set(name, { window, seenAt: at });
  if (model !== null && EXTENDED_SUFFIX.test(model) && !reported.has(model)) {
    const window = reported.get(model.replace(EXTENDED_SUFFIX, ''));
    if (window !== undefined) windows.set(model, { window, seenAt: at });
  }
  writeAtomic(
    contextWindowsFile(stateDir),
    `${JSON.stringify(Object.fromEntries(windows))}\n`,
    SECRET_MODE,
  );
}

export function knownContextWindow(stateDir: string, model: string | null): number | null {
  return model === null ? null : (readWindows(stateDir).get(model)?.window ?? null);
}
