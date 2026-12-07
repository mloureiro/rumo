import {
  Button,
  Group,
  Popover,
  SimpleGrid,
  Stack,
  Text,
  Tooltip,
  UnstyledButton,
} from '@mantine/core';
import { useState, type ReactNode } from 'react';

import { ICONS, iconLabel } from '../components/icon-label.js';
import { Smiley } from '../components/icons.js';

function triggerLabel(value: string, name: string | undefined): string {
  if (name !== undefined) {
    return value === '' ? `Add an icon to ${name}` : `Change icon for ${name}`;
  }
  return value === '' ? 'Add a task icon' : `Task icon: ${iconLabel(value)}. Change icon`;
}

export function IconPicker(props: {
  readonly value: string;
  readonly onChange: (icon: string) => void;
  readonly recent?: readonly string[];
  readonly name?: string;
  readonly empty?: ReactNode;
}): ReactNode {
  const [opened, setOpened] = useState(false);
  const choose = (icon: string): void => {
    props.onChange(icon);
    setOpened(false);
  };
  return (
    <Popover
      opened={opened}
      onChange={setOpened}
      withinPortal={false}
      position="bottom-start"
      trapFocus
      returnFocus
    >
      <Popover.Target>
        <Tooltip label="Change icon" disabled={props.name === undefined || opened}>
          <button
            type="button"
            className="rumo-new-task-icon"
            aria-label={triggerLabel(props.value, props.name)}
            aria-haspopup="dialog"
            aria-expanded={opened}
            data-empty={props.value === '' ? '' : undefined}
            onClick={() => setOpened((current) => !current)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setOpened(false);
            }}
          >
            {props.value === ''
              ? (props.empty ?? (
                  <Smiley size="var(--rumo-icon-lg)" weight="bold" aria-hidden="true" />
                ))
              : props.value}
          </button>
        </Tooltip>
      </Popover.Target>
      <Popover.Dropdown>
        {props.recent === undefined || props.recent.length === 0 ? null : (
          <Stack gap={4} mb="xs" role="group" aria-label="Recent icons">
            <Text size="xs" c="dimmed">
              Recent
            </Text>
            <SimpleGrid cols={6} spacing={4}>
              {props.recent.map((icon) => (
                <UnstyledButton
                  key={icon}
                  className="rumo-icon-tile"
                  aria-label={iconLabel(icon)}
                  onClick={() => choose(icon)}
                  fz="xl"
                  ta="center"
                  p={4}
                >
                  {icon}
                </UnstyledButton>
              ))}
            </SimpleGrid>
          </Stack>
        )}
        <SimpleGrid cols={6} spacing={4}>
          {ICONS.map((icon) => (
            <UnstyledButton
              key={icon}
              className="rumo-icon-tile"
              aria-label={iconLabel(icon)}
              onClick={() => choose(icon)}
              fz="xl"
              ta="center"
              p={4}
            >
              {icon}
            </UnstyledButton>
          ))}
        </SimpleGrid>
        <Group justify="flex-end" mt="xs">
          <Button size="compact-xs" variant="subtle" onClick={() => choose('')}>
            No icon
          </Button>
        </Group>
      </Popover.Dropdown>
    </Popover>
  );
}
