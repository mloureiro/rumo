import { createContext, type FocusEvent, type KeyboardEvent } from 'react';

import type { BoxGroups } from '../board/boxes.js';
import type { BoardCard } from '../../tasks/card-model.js';
import type { MovePlan } from './drag-plan.js';
import type { PlanAt } from './move-steps.js';

export interface CardKeys {
  onKeyDownCapture(event: KeyboardEvent<HTMLElement>): void;
  onKeyUp(event: KeyboardEvent<HTMLElement>): void;
  onBlur(event: FocusEvent<HTMLElement>): void;
}

// Kept the same for the life of the page, so that a card does not render again when another moves.
export interface CardControls {
  keysFor(card: BoardCard): CardKeys;
  menuOpened(card: BoardCard): void;
  menuClosed(): void;
}

export interface MenuControls {
  readonly boxes: BoxGroups;
  planAt(card: BoardCard): PlanAt;
  move(card: BoardCard, plan: MovePlan): void;
  reopen(card: BoardCard): void;
}

export const CardControlsContext = createContext<CardControls | null>(null);
export const MenuControlsContext = createContext<MenuControls | null>(null);
