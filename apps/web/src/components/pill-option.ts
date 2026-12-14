import type { ReactNode } from 'react';

export interface PillOption {
  readonly value: string;
  readonly label: string;
}

export interface PillAction {
  readonly label: string;
  readonly hint?: string;
  readonly icon: ReactNode;
  readonly onPick: () => void;
}

export function optionLabel(options: readonly PillOption[], value: string): string {
  return options.find((option) => option.value === value)?.label ?? value;
}
