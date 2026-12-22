import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';

export const CAFFEINATE = '/usr/bin/caffeinate';

export type AwakeSpawner = (command: string, args: string[], options: SpawnOptions) => ChildProcess;

export function keepAwake(
  platform: NodeJS.Platform,
  pid: number,
  start: AwakeSpawner = spawn,
  onError: (message: string) => void = () => undefined,
): () => void {
  if (platform !== 'darwin') return () => undefined;
  let child: ChildProcess;
  try {
    child = start(CAFFEINATE, ['-i', '-w', String(pid)], { stdio: 'ignore', detached: true });
  } catch (error) {
    onError(error instanceof Error ? error.message : String(error));
    return () => undefined;
  }
  child.on('error', (error) => onError(error.message));
  child.unref();
  return () => {
    child.kill();
  };
}
