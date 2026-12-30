import { useRef, useState } from 'react';

import { createFailureSentence, failureKindOf, type CreatedNoun } from './request-failure.js';

export function useCreateId(noun: CreatedNoun, lead: string) {
  const [id, setId] = useState(() => crypto.randomUUID());
  const tried = useRef(false);
  return {
    id,
    failureOf(cause: unknown): string {
      const retried = tried.current;
      tried.current = true;
      // An older server refuses a repeated id for ever, so the next try needs a new one.
      if (retried && failureKindOf(cause) === 'conflict') {
        tried.current = false;
        setId(crypto.randomUUID());
      }
      return createFailureSentence(noun, lead, cause, retried);
    },
  };
}
