export interface PillOption {
  readonly value: string;
  readonly label: string;
}

export function optionLabel(options: readonly PillOption[], value: string): string {
  return options.find((option) => option.value === value)?.label ?? value;
}
