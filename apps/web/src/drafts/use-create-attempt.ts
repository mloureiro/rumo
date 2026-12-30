import { useRef, useState } from 'react';

import { useDraftStore } from './use-draft.js';

export interface CreateAttempt {
  readonly id: string;
  readonly edited: boolean;
  readonly content?: string;
}

export interface CreateAttempts {
  current(): CreateAttempt | null;
  begin(content?: string): CreateAttempt;
  edit(): void;
  end(): void;
}

const parseAttempt = (raw: string | null): CreateAttempt | null => {
  if (raw === null) return null;
  try {
    const { id, edited, content } = JSON.parse(raw) as {
      id?: unknown;
      edited?: unknown;
      content?: unknown;
    };
    return typeof id === 'string'
      ? { id, edited: edited === true, ...(typeof content === 'string' ? { content } : {}) }
      : null;
  } catch {
    return null;
  }
};

export function useCreateAttempt(name: string): CreateAttempts {
  const store = useDraftStore();
  const key = `${name}:attempt`;
  const stored = (): CreateAttempt | null => parseAttempt(store?.read(key) ?? null);
  // Another dialog may clear the store while this one still shows the text that was sent.
  const [found] = useState(stored);
  const remembered = useRef(found);
  const current = (): CreateAttempt | null => stored() ?? remembered.current;
  const keep = (attempt: CreateAttempt): CreateAttempt => {
    remembered.current = attempt;
    store?.write(key, JSON.stringify(attempt));
    return attempt;
  };
  return {
    current,
    begin: (content = '') => {
      const prior = current();
      return keep(
        prior !== null && (prior.content ?? '') === content
          ? prior
          : { id: crypto.randomUUID(), edited: false, content },
      );
    },
    edit: () => {
      const attempt = current();
      if (attempt !== null) keep({ ...attempt, edited: true });
    },
    end: () => {
      remembered.current = null;
      store?.clear(key);
    },
  };
}
