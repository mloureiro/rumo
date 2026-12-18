import { useCallback, useEffect, useState, type ReactNode } from 'react';

import { Check, Warning } from './icons.js';
import { useFailure } from './use-failure.js';

export const SAVED_MS = 3_000;
export const NOT_SAVED = 'Not saved. Try again.';

type Mark =
  | { readonly key: string; readonly state: 'saved' }
  | { readonly key: string; readonly state: 'failed'; readonly sentence: string };

export type SaveResult = boolean | null | { readonly failed: string };

export interface SaveMarks {
  readonly mark: Mark | null;
  readonly saving: string | null;
  apply(
    key: string,
    call: () => Promise<SaveResult>,
    options?: { readonly failed?: string; readonly toast?: boolean },
  ): Promise<void>;
  clear(key: string): void;
}

export function useSaveMarks(options?: { readonly toast?: boolean }): SaveMarks {
  const toast = options?.toast === true;
  const [mark, setMark] = useState<Mark | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const { report } = useFailure<string>();

  useEffect(() => {
    if (mark?.state !== 'saved') return undefined;
    const timer = setTimeout(() => setMark(null), SAVED_MS);
    return () => clearTimeout(timer);
  }, [mark]);

  const apply = useCallback(
    async (
      key: string,
      call: () => Promise<SaveResult>,
      applyOptions?: { readonly failed?: string; readonly toast?: boolean },
    ): Promise<void> => {
      setMark(null);
      setSaving(key);
      const result = await call();
      setSaving(null);
      if (result === null) {
        setMark(null);
      } else if (result === true) {
        setMark({ key, state: 'saved' });
      } else {
        const sentence = result === false ? (applyOptions?.failed ?? NOT_SAVED) : result.failed;
        setMark({ key, state: 'failed', sentence });
        if (applyOptions?.toast ?? toast) report(sentence, key);
      }
    },
    [report, toast],
  );

  const clear = useCallback((key: string): void => {
    setMark((current) => (current?.key === key ? null : current));
  }, []);

  return { mark, saving, apply, clear };
}

export function SaveMark(props: { readonly marks: SaveMarks; readonly name: string }): ReactNode {
  const { mark } = props.marks;
  if (mark === null || mark.key !== props.name) return null;
  return mark.state === 'saved' ? (
    <span className="rumo-save-mark" data-state="saved" aria-live="polite">
      <Check size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
      Saved
    </span>
  ) : (
    <span className="rumo-save-mark" data-state="failed" role="alert">
      <Warning size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
      {mark.sentence}
    </span>
  );
}
