import { once } from 'node:events';
import { createWriteStream, type WriteStream } from 'node:fs';
import { lstat, rename } from 'node:fs/promises';
import { finished } from 'node:stream/promises';

export interface RotatingFile {
  write(line: string): void;
  close(): Promise<void>;
}

export const openRotatingFile = async (path: string, limit: number): Promise<RotatingFile> => {
  const report = (error: Error): void => {
    process.stderr.write(`rumo-api: access log ${path}: ${error.message}\n`);
  };
  const open = (): WriteStream => createWriteStream(path, { flags: 'a' }).on('error', report);
  const end = async (target: WriteStream): Promise<void> => {
    target.end();
    await finished(target).catch(() => undefined);
  };

  let stream = open();
  await once(stream, 'open');
  const found = await lstat(path);
  const rotates = found.isFile();
  let size = found.size;
  let rotateAbove = limit;
  let waiting: string[] | null = null;
  let rotation = Promise.resolve();
  let renameReported = false;

  const append = (line: string): void => {
    stream.write(line);
    size += Buffer.byteLength(line);
  };

  const write = (line: string): void => {
    if (waiting !== null) {
      waiting.push(line);
    } else if (rotates && size > 0 && size + Buffer.byteLength(line) > rotateAbove) {
      waiting = [line];
      rotation = rotate();
    } else {
      append(line);
    }
  };

  const rotate = async (): Promise<void> => {
    await end(stream);
    try {
      await rename(path, `${path}.1`);
      size = 0;
      rotateAbove = limit;
    } catch (error) {
      if (!renameReported) report(error as Error);
      renameReported = true;
      rotateAbove = size + limit;
    }
    stream = open();
    const [first, ...rest] = waiting ?? [];
    waiting = null;
    // The first held line goes in unchecked, so a line longer than the limit cannot rotate for ever.
    if (first !== undefined) append(first);
    for (const line of rest) write(line);
  };

  let closed = false;
  return {
    write: (line) => {
      if (!closed) write(line);
    },
    close: async () => {
      closed = true;
      while (waiting !== null) await rotation;
      await end(stream);
    },
  };
};
