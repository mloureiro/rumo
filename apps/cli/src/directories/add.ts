import { statSync } from 'node:fs';

import type { Context } from '../commands/context.js';

const GITHUB_REMOTE = /github\.com[:/]([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/;

export function pathKind(target: string): 'directory' | 'file' | 'missing' {
  try {
    return statSync(target).isDirectory() ? 'directory' : 'file';
  } catch {
    return 'missing';
  }
}

export function isDirectory(target: string): boolean {
  return pathKind(target) === 'directory';
}

export async function repoOf(ctx: Context, directory: string): Promise<string | null> {
  try {
    const result = await ctx.rt.exec('git', ['remote', 'get-url', 'origin'], {
      cwd: directory,
      timeoutMs: 5000,
      maxBytes: 4096,
    });
    if (result.code !== 0) return null;
    const match = GITHUB_REMOTE.exec(result.stdout.trim());
    return match === null ? null : `${match[1]}/${match[2]}`;
  } catch {
    return null;
  }
}
