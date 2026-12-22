import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';

import { SUGGESTED_REPLY_CLOSE, SUGGESTED_REPLY_OPEN } from './rules.js';

export type Said = { readonly kind: 'comment'; readonly digest: string } | { readonly kind: 'ask' };

export const REPLY_MAX_CHARS = 90_000;
export const REPLY_CUT_LINE = '… The full reply is in the Transcript.';

const saidFile = (runDir: string, task: string): string => path.join(runDir, `${task}.said`);

export function digestOf(text: string): string {
  return createHash('sha256').update(text.replace(/\s+/g, ' ').trim()).digest('hex');
}

export function recordSaid(runDir: string, task: string, entry: Said): void {
  mkdirSync(runDir, { recursive: true, mode: 0o700 });
  appendFileSync(saidFile(runDir, task), `${JSON.stringify(entry)}\n`, { mode: 0o600 });
}

export function readSaid(runDir: string, task: string): Said[] {
  let raw: string;
  try {
    raw = readFileSync(saidFile(runDir, task), 'utf8');
  } catch {
    return [];
  }
  const entries: Said[] = [];
  for (const line of raw.split('\n')) {
    if (line === '') continue;
    try {
      const entry = JSON.parse(line) as Said;
      if (entry.kind === 'ask' || (entry.kind === 'comment' && typeof entry.digest === 'string')) {
        entries.push(entry);
      }
    } catch {
      continue;
    }
  }
  return entries;
}

export function clearSaid(runDir: string, task: string): void {
  rmSync(saidFile(runDir, task), { force: true });
}

export function alreadySaid(said: readonly Said[], reply: string): boolean {
  const digest = digestOf(reply);
  return said.some((entry) => entry.kind === 'ask' || entry.digest === digest);
}

export function replyText(raw: string): string {
  if (raw.length <= REPLY_MAX_CHARS) return raw;
  const head = raw.slice(0, REPLY_MAX_CHARS);
  const cut = head.lastIndexOf('\n');
  return `${(cut > 0 ? head.slice(0, cut) : head).trimEnd()}\n\n${REPLY_CUT_LINE}`;
}

export function splitSuggestion(reply: string): { body: string; suggestion: string | null } {
  const whole = { body: reply, suggestion: null };
  const trimmed = reply.trimEnd();
  if (!trimmed.endsWith(SUGGESTED_REPLY_CLOSE)) return whole;
  const closeAt = trimmed.length - SUGGESTED_REPLY_CLOSE.length;
  const openAt = trimmed.lastIndexOf(SUGGESTED_REPLY_OPEN, closeAt);
  if (openAt === -1) return whole;
  const body = trimmed.slice(0, openAt).trimEnd();
  if (body === '') return whole;
  const suggestion = trimmed.slice(openAt + SUGGESTED_REPLY_OPEN.length, closeAt).trim();
  return { body, suggestion: suggestion === '' ? null : suggestion };
}
