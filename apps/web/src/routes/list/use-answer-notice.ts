import { useLayoutEffect, useRef } from 'react';

import type { Notice } from './use-list-writes.js';

export function useAnswerNotice(input: {
  readonly answer: Notice | null;
  readonly shown: boolean;
  readonly backInNeedsMe: boolean;
  readonly readAt: number | undefined;
  readonly onEnd: () => void;
}): void {
  const { answer, shown, backInNeedsMe, readAt, onEnd } = input;
  const onScreen = useRef<{ answer: Notice; readAt: number | undefined } | null>(null);
  const scrolled = useRef<Notice | null>(null);

  useLayoutEffect(() => {
    if (answer === null) return;
    // The List on screen when the command answers can be the one from before it.
    if (onScreen.current?.answer !== answer) onScreen.current = { answer, readAt };
    else if (backInNeedsMe && readAt !== onScreen.current.readAt) onEnd();
  }, [answer, backInNeedsMe, readAt, onEnd]);

  useLayoutEffect(() => {
    if (!shown || answer === null || scrolled.current === answer) return;
    scrolled.current = answer;
    const next = document.activeElement;
    if (next?.matches('.rumo-list-title a, [data-heading]') !== true) return;
    (next.closest('.rumo-list-row') ?? next).scrollIntoView({ block: 'nearest' });
    document.querySelector('.rumo-list-notice')?.scrollIntoView({ block: 'nearest' });
  }, [shown, answer]);
}
