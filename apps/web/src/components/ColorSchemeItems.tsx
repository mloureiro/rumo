import { Group, Menu } from '@mantine/core';
import type { ReactNode } from 'react';

import { COLOUR_SCHEME_CHOICES, useColourSchemeChoice } from './colour-scheme-choice.js';
import { Check, Palette } from './icons.js';

export function ColorSchemeItems(): ReactNode {
  const scheme = useColourSchemeChoice();
  return (
    <>
      <Menu.Label>
        <Group gap="xs" wrap="nowrap">
          <Palette size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
          Colour scheme
        </Group>
      </Menu.Label>
      <Menu.RadioGroup value={scheme.value} onChange={scheme.set}>
        {COLOUR_SCHEME_CHOICES.map((choice) => (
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
