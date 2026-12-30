import { Button } from '@mantine/core';
import { useId, type ReactNode, type Ref } from 'react';

import { GitMerge } from '../../components/icons.js';
import { SilentReason } from '../../components/SilentReason.js';
import { useSilentReason } from '../../components/use-silent-reason.js';

export function MoveMergedButton(props: {
  readonly ref: Ref<HTMLButtonElement>;
  readonly count: number;
  readonly moving: boolean;
  readonly silentServer: string | null;
  readonly onMove: (() => void) | undefined;
}): ReactNode {
  const { count, moving, silentServer } = props;
  const reason = useSilentReason('Move merged to Done', silentServer ?? undefined);
  const silent = silentServer === null ? null : reason;
  const reasonId = useId();
  const blocked = moving || silent !== null;
  return (
    <>
      <Button
        ref={props.ref}
        className="rumo-col-merged"
        variant="subtle"
        size="compact-sm"
        fullWidth
        leftSection={<GitMerge size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
        aria-disabled={blocked || undefined}
        aria-describedby={silent === null ? undefined : reasonId}
        {...(blocked ? { 'data-disabled': true } : {})}
        onClick={() => {
          if (!blocked) props.onMove?.();
        }}
      >
        Move merged to Done ({count})
      </Button>
      <SilentReason id={reasonId} reason={silent} />
    </>
  );
}
