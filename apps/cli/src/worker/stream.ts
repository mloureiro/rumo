export type DraftKind = 'text' | 'thinking' | 'tool_use' | 'tool_result' | 'result';

export interface Draft {
  readonly kind: DraftKind;
  readonly parent: string | null;
  readonly data: Record<string, unknown>;
  readonly output?: string;
}

export interface ContextReading {
  readonly used: number;
  readonly model: string | null;
}

export const MAX_DATA_TEXT_BYTES = 900_000;
export const MAX_OUTPUT_CHARS = 256 * 1024;

export function truncateUtf8(text: string, maxBytes: number): string {
  const bytes = Buffer.from(text, 'utf8');
  if (bytes.length <= maxBytes) return text;
  return new TextDecoder('utf-8', { fatal: false })
    .decode(bytes.subarray(0, maxBytes))
    .replace(/�+$/, '');
}
