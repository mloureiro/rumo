import { useMantineColorScheme, type MantineColorScheme } from '@mantine/core';

export const COLOUR_SCHEME_CHOICES: readonly { value: MantineColorScheme; label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'auto', label: 'System' },
];

const isChoice = (value: string): value is MantineColorScheme =>
  COLOUR_SCHEME_CHOICES.some((choice) => choice.value === value);

export function useColourSchemeChoice(): {
  readonly value: MantineColorScheme;
  readonly set: (value: string) => void;
} {
  const { colorScheme, setColorScheme } = useMantineColorScheme();
  return {
    value: colorScheme,
    set: (value) => {
      if (isChoice(value)) setColorScheme(value);
    },
  };
}
