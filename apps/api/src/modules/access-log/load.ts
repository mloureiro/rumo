const WINDOW_SECONDS = 60;

export interface LoadReading {
  perMinute: number;
  lastAnswerMs: number | null;
}

export interface Load {
  add(ms: number): void;
  read(): LoadReading;
}

export const createLoad = (nowMs: () => number): Load => {
  const buckets = Array.from({ length: WINDOW_SECONDS }, () => ({ second: -Infinity, count: 0 }));
  let lastAnswerMs: number | null = null;
  const currentSecond = (): number => Math.floor(nowMs() / 1000);
  return {
    add: (ms) => {
      const second = currentSecond();
      const bucket = buckets[second % WINDOW_SECONDS]!;
      if (bucket.second !== second) {
        bucket.second = second;
        bucket.count = 0;
      }
      bucket.count += 1;
      lastAnswerMs = ms;
    },
    read: () => {
      const oldest = currentSecond() - WINDOW_SECONDS;
      const perMinute = buckets.reduce(
        (sum, bucket) => (bucket.second > oldest ? sum + bucket.count : sum),
        0,
      );
      return { perMinute, lastAnswerMs };
    },
  };
};
