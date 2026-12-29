export interface Coalescer {
  schedule(): void;
  dispose(): void;
}

export const coalesce = (delayMs: number, flush: () => void): Coalescer => {
  let pending: NodeJS.Timeout | null = null;
  return {
    schedule: () => {
      if (pending !== null) return;
      pending = setTimeout(() => {
        pending = null;
        flush();
      }, delayMs);
    },
    dispose: () => {
      if (pending !== null) clearTimeout(pending);
    },
  };
};
