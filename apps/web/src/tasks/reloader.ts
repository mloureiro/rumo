export interface Reloader {
  request(): void;
  stop(): void;
}

export type Rest = (ms: number) => Promise<void>;

export interface ReloaderOptions {
  readonly read: (rest: Rest) => Promise<unknown>;
  readonly gapMs: number;
}

export function createReloader({ read, gapMs }: ReloaderOptions): Reloader {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let endedAt = Number.NEGATIVE_INFINITY;
  let reading = false;
  let wanted = false;
  let stopped = false;

  // Only for the time before the read asks the server: that read then covers every request so far.
  const rest: Rest = (ms) =>
    new Promise((resolve) => {
      if (stopped) return;
      timer = setTimeout(() => {
        wanted = false;
        resolve();
      }, ms);
    });
  const ended = (): void => {
    reading = false;
    timer = undefined;
    endedAt = Date.now();
    if (!wanted) return;
    wanted = false;
    schedule();
  };
  const start = (): void => {
    timer = undefined;
    reading = true;
    void read(rest).then(ended, ended);
  };
  const schedule = (): void => {
    // A clock set back would otherwise leave a rest longer than the gap itself.
    const wait = Math.min(endedAt + gapMs - Date.now(), gapMs);
    if (wait <= 0) start();
    else timer = setTimeout(start, wait);
  };

  return {
    request: () => {
      if (stopped) return;
      if (reading) wanted = true;
      else if (timer === undefined) schedule();
    },
    stop: () => {
      stopped = true;
      wanted = false;
      clearTimeout(timer);
    },
  };
}
