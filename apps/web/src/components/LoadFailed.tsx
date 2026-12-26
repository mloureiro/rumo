import { Button } from '@mantine/core';
import { useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react';

import { ArrowsClockwise } from './icons.js';
import { Notice } from './Notice.js';
import { focusPageStart } from './page-start.js';

const ICON = 'var(--rumo-icon-md)';

export const loadFailed = (query: {
  readonly isError: boolean;
  readonly data: unknown;
  readonly errorUpdateCount: number;
}): boolean => query.isError || (query.data === undefined && query.errorUpdateCount > 0);

// A retry with no data yet clears the query's error, so the last one is kept to go on showing it.
export const useLoadError = (
  query: {
    readonly error: unknown;
    readonly data: unknown;
    readonly errorUpdateCount: number;
  },
  id: string,
): unknown => {
  const [kept, setKept] = useState<{ readonly id: string; readonly error: unknown }>();
  if (query.error !== null && (kept?.id !== id || kept.error !== query.error)) {
    setKept({ id, error: query.error });
  }
  if (query.error !== null || query.data !== undefined || query.errorUpdateCount === 0) {
    return query.error;
  }
  return kept?.id === id ? kept.error : null;
};

export function RetryButton(props: {
  readonly onClick: () => void;
  readonly busy?: boolean;
  readonly buttonRef?: Ref<HTMLButtonElement>;
}): ReactNode {
  const busy = props.busy === true;
  return (
    <Button
      ref={props.buttonRef}
      variant="default"
      size="compact-sm"
      leftSection={<ArrowsClockwise size={ICON} weight="bold" aria-hidden="true" />}
      aria-disabled={busy || undefined}
      {...(busy ? { 'data-disabled': true } : {})}
      onClick={() => {
        if (!busy) props.onClick();
      }}
    >
      Try again
    </Button>
  );
}

export function LoadFailed(props: {
  readonly children: ReactNode;
  readonly onRetry: () => unknown;
}): ReactNode {
  const [busy, setBusy] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  useLayoutEffect(
    () => () => {
      if (button.current !== null && button.current === document.activeElement) focusPageStart();
    },
    [],
  );
  const retry = (): void => {
    const result = props.onRetry();
    if (!(result instanceof Promise)) return;
    setBusy(true);
    void result.finally(() => setBusy(false));
  };
  return (
    <Notice tone="danger" action={<RetryButton buttonRef={button} busy={busy} onClick={retry} />}>
      {props.children}
    </Notice>
  );
}
