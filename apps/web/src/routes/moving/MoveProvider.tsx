import { VisuallyHidden } from '@mantine/core';
import type { ReactNode } from 'react';

import { ProposalStartDialog } from '../board/ProposalStartDialog.js';
import { useOpenOnServer } from '../list/row-open.js';
import { KeyboardHint } from './KeyboardHint.js';
import { CardControlsContext, MenuControlsContext } from './move-context.js';
import type { MoveControls } from './use-move-controls.js';
import type { Mover } from './use-move.js';

export function MoveProvider(props: {
  readonly controls: MoveControls;
  readonly mover: Mover;
  readonly children: ReactNode;
}): ReactNode {
  const { controls, mover } = props;
  const openOnServer = useOpenOnServer();
  const { planned } = controls.keyboard;
  const { pending } = mover;
  const start = (text: string, anyway: boolean): void => {
    if (pending === null) return;
    controls.follow(pending.card);
    void mover.start(text, anyway);
  };
  return (
    <CardControlsContext value={controls.card}>
      <MenuControlsContext value={controls.menu}>
        {props.children}
        {planned === null ? null : <KeyboardHint plan={planned} />}
        <VisuallyHidden role="status" aria-live="polite">
          {mover.said}
        </VisuallyHidden>
        <ProposalStartDialog
          proposal={
            pending === null
              ? null
              : {
                  id: pending.card.task.id,
                  title: pending.card.title,
                  text: pending.prompt.text,
                  blockers: pending.card.blockers,
                }
          }
          serverId={pending?.card.serverId}
          onClose={mover.cancelStart}
          onStart={(text) => start(text, false)}
          onStartAnyway={(text) => start(text, true)}
          onOpenTask={() => {
            if (pending !== null) openOnServer(pending.card);
          }}
        />
      </MenuControlsContext>
    </CardControlsContext>
  );
}
