export class NoAnswerError extends Error {
  constructor() {
    super('The server did not answer in time.');
    this.name = 'NoAnswerError';
  }
}

export async function withDeadline<T>(
  ms: number,
  signal: AbortSignal | undefined,
  work: (inner: AbortSignal) => Promise<T>,
): Promise<T> {
  if (signal?.aborted === true) throw signal.reason;
  const inner = new AbortController();
  let fail: (reason: unknown) => void = () => undefined;
  const cut = new Promise<never>((_resolve, reject) => {
    fail = reject;
  });
  // The rejection comes first, so that work which rejects on its own abort cannot win the race.
  const end = (reason: unknown): void => {
    fail(reason);
    inner.abort(reason);
  };
  const abort = (): void => end(signal?.reason);
  const timer = setTimeout(() => end(new NoAnswerError()), ms);
  signal?.addEventListener('abort', abort, { once: true });
  try {
    return await Promise.race([work(inner.signal), cut]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}
