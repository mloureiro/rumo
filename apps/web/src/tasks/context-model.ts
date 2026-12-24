import type { UiRunContext } from '@rumo/contract';
import { bindings, open, type Keys } from '@rumo/sealing';

export const CONTEXT_FEATURE = 'context-usage';
export const AUTO_COMPACT_PERCENT = 80;

export interface ContextLimit {
  readonly window: number;
  readonly percent: number;
}

export interface ContextUsage {
  readonly used: number;
  readonly limit: ContextLimit | null;
}

const positive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

export async function readContext(
  keys: Keys,
  taskId: string,
  context: UiRunContext | null,
): Promise<ContextUsage | null> {
  if (context === null) return null;
  try {
    const text = await open(
      keys,
      bindings.transcript({ field: 'tr.data', taskId, runId: context.runId, seq: context.seq }),
      context.data,
    );
    const body: unknown = JSON.parse(text);
    if (body === null || typeof body !== 'object') return null;
    const { used, window, windowReported } = body as {
      used?: unknown;
      window?: unknown;
      windowReported?: unknown;
    };
    if (typeof used !== 'number' || !Number.isFinite(used) || used < 0) return null;
    const limit =
      windowReported === true && positive(window)
        ? { window, percent: Math.min(100, Math.round((used / window) * 1000) / 10) }
        : null;
    return { used, limit };
  } catch {
    return null;
  }
}

export const tokensText = (tokens: number): string => {
  if (tokens >= 1_000_000) return `${Math.round(tokens / 100_000) / 10}M`;
  return tokens >= 1000 ? `${Math.round(tokens / 100) / 10}k` : String(tokens);
};
