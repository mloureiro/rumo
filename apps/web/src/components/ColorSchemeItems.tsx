import { Group, Menu, useMantineColorScheme, type MantineColorScheme } from '@mantine/core';
import type { ReactNode } from 'react';

import { Check, Palette } from './icons.js';

const CHOICES: readonly { value: MantineColorScheme; label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'auto', label: 'System' },
];

const isChoice = (value: string): value is MantineColorScheme =>
  CHOICES.some((choice) => choice.value === value);

export function ColorSchemeItems(): ReactNode {
  const { colorScheme, setColorScheme } = useMantineColorScheme();
  return (
    <>
      <Menu.Label>
        <Group gap="xs" wrap="nowrap">
          <Palette size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
          Colour scheme
        </Group>
      </Menu.Label>
      <Menu.RadioGroup
        value={colorScheme}
        onChange={(value) => {
          if (isChoice(value)) setColorScheme(value);
        }}
      >
        {CHOICES.map((choice) => (
          <Menu.RadioItem
            key={choice.value}
            value={choice.value}
            closeMenuOnClick
            checkIcon={<Check size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
          >
            {choice.label}
          </Menu.RadioItem>
        ))}
      </Menu.RadioGroup>
    </>
  );
}
