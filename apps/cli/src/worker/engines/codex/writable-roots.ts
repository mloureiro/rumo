import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';

function statOrNull(file: string): ReturnType<typeof statSync> | null {
  try {
    return statSync(file);
  } catch {
    return null;
  }
}

function textOrNull(file: string): string | null {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

export function gitCommonDir(start: string): string | null {
  for (let directory = start; ; directory = path.dirname(directory)) {
    const dotGit = path.join(directory, '.git');
    const stat = statOrNull(dotGit);
    if (stat?.isDirectory() === true) return dotGit;
    if (stat?.isFile() === true) {
      const pointer = /^gitdir:\s*(.+)$/m.exec(textOrNull(dotGit) ?? '')?.[1];
      if (pointer === undefined) return null;
      const gitDir = path.resolve(directory, pointer.trim());
      const common = textOrNull(path.join(gitDir, 'commondir'));
      return common === null ? gitDir : path.resolve(gitDir, common.trim());
    }
    if (path.dirname(directory) === directory) return null;
  }
}

export function writableRootsFor(input: {
  readonly cwd: string;
  readonly runDir: string;
  readonly stateDir: string;
}): string[] {
  const roots = [gitCommonDir(input.cwd), input.stateDir, input.runDir];
  return [...new Set(roots.filter((root): root is string => root !== null))];
}
