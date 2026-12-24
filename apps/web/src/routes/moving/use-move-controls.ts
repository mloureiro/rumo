import { useRef } from 'react';

import { boxOf } from '../board/boxes.js';
import { cardUid, type BoardCard } from '../../tasks/card-model.js';
import type { CardControls, MenuControls } from './move-context.js';
import { useKeepFocus } from './use-keep-focus.js';
import { useKeyboardMove, type KeyboardMove, type KeyboardOptions } from './use-keyboard-move.js';

export interface MoveControls {
  readonly keyboard: KeyboardMove;
  readonly card: CardControls;
  readonly menu: MenuControls;
  follow(card: BoardCard): void;
}

export function useMoveControls(
  options: Omit<KeyboardOptions, 'focus'> & { readonly onReopen?: (card: BoardCard) => void },
): MoveControls {
  const focus = useKeepFocus();
  const keyboard = useKeyboardMove({ ...options, focus });
  const { boxes, mover, onReopen } = options;

  const follow = (card: BoardCard): void =>
    focus.keep({
      uid: cardUid(card),
      control: 'grip',
      next: keyboard.nextTo(card),
      box: boxOf(card),
    });

  const menu: MenuControls = {
    boxes,
    planAt: (card) => (box, index) => mover.plan(card, box, index, boxes),
    move: (card, plan) => {
      follow(card);
      void mover.move(card, plan, boxes);
    },
    reopen: (card) => {
      follow(card);
      onReopen?.(card);
    },
  };

  const latest = useRef({ keyboard, follow, release: focus.release });
  latest.current = { keyboard, follow, release: focus.release };
  const card = useRef<CardControls>({
    keysFor: (moving) => ({
      onKeyDownCapture: (event) => latest.current.keyboard.onKeyDown(moving, event),
      onKeyUp: (event) => {
        // Firefox presses a button when Space is let go.
        if (event.key === ' ') event.preventDefault();
      },
      onBlur: () => latest.current.keyboard.onBlur(moving),
    }),
    menuOpened: (moving) => {
      latest.current.keyboard.cancel();
      latest.current.follow(moving);
    },
    menuClosed: () => latest.current.release(),
  }).current;

  return { keyboard, card, menu, follow };
}
