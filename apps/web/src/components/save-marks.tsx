import { useCallback, useEffect, useState, type ReactNode } from 'react';

import { Check, Warning } from './icons.js';

export const SAVED_MS = 3_000;
export const NOT_SAVED = 'Not saved. Try again.';

interface Mark {
  readonly key: string;
  readonly state: 'saved' | 'failed';
}

export interface SaveMarks {
  readonly mark: Mark | null;
  readonly saving: string | null;
  apply(key: string, call: () => Promise<boolean | null>): Promise<void>;
  clear(key: string): void;
}

export function useSaveMarks(): SaveMarks {
  const [mark, setMark] = useState<Mark | null>(null);
  const [saving, setSaving] = useState<string | null>(null);

  useEffect(() => {
    if (mark?.state !== 'saved') return undefined;
    const timer = setTimeout(() => setMark(null), SAVED_MS);
    return () => clearTimeout(timer);
  }, [mark]);

  const apply = useCallback(
    async (key: string, call: () => Promise<boolean | null>): Promise<void> => {
      setMark(null);
      setSaving(key);
      const ok = await call();
      setSaving(null);
      setMark(ok === null ? null : { key, state: ok ? 'saved' : 'failed' });
    },
    [],
  );

  const clear = useCallback((key: string): void => {
    setMark((current) => (current?.key === key ? null : current));
  }, []);

  return { mark, saving, apply, clear };
}

export function SaveMark(props: {
  readonly marks: SaveMarks;
  readonly name: string;
  readonly failed?: string;
}): ReactNode {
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
      {props.failed ?? NOT_SAVED}
    </span>
  );
}
