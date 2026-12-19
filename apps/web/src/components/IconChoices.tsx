import {
  Button,
  Group,
  SegmentedControl,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  UnstyledButton,
} from '@mantine/core';
import { isEmojiIcon, parseIcon, phosphorIcon } from '@rumo/contract';
import { useState, type ReactNode } from 'react';

import { useCompactShell } from './layout-tier.js';
import { IconGlyph } from './IconGlyph.js';
import { ICONS, iconLabel } from './icon-label.js';
import { MagnifyingGlass } from './icons.js';
import { PHOSPHOR_ICONS } from './phosphor-catalogue.js';
import './icon-choices.css';

type Tab = 'emoji' | 'icons';

const TILE = { fz: 'xl', ta: 'center', p: 4 } as const;

function Tile(props: {
  readonly icon: string;
  readonly onChoose: (icon: string) => void;
}): ReactNode {
  return (
    <UnstyledButton
      className="rumo-icon-tile"
      aria-label={iconLabel(props.icon)}
      onClick={() => props.onChoose(props.icon)}
      {...TILE}
    >
      <IconGlyph value={props.icon} fallback={null} />
    </UnstyledButton>
  );
}

function matches(label: string, query: string): boolean {
  return query === '' || label.toLowerCase().includes(query);
}

function OtherEmoji(props: { readonly onChoose: (icon: string) => void }): ReactNode {
  const [text, setText] = useState('');
  const [refused, setRefused] = useState(false);
  return (
    <TextInput
      size="xs"
      label="Other emoji"
      value={text}
      error={refused ? 'Type one emoji' : null}
      onChange={(event) => {
        setText(event.currentTarget.value);
        setRefused(false);
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Enter') return;
        event.preventDefault();
        event.stopPropagation();
        const value = text.trim();
        if (value === '') return;
        if (isEmojiIcon(value)) props.onChoose(value);
        else setRefused(true);
      }}
    />
  );
}

export function IconChoices(props: {
  readonly value: string;
  readonly recent?: readonly string[] | undefined;
  readonly onChoose: (icon: string) => void;
}): ReactNode {
  const compact = useCompactShell();
  const [tab, setTab] = useState<Tab>(
    parseIcon(props.value).kind === 'phosphor' ? 'icons' : 'emoji',
  );
  const [search, setSearch] = useState('');
  const query = search.trim().toLowerCase();
  const emojis = ICONS.filter((icon) => matches(iconLabel(icon), query));
  const glyphs = PHOSPHOR_ICONS.filter((entry) => matches(entry.words, query));
  const shown = tab === 'emoji' ? emojis.length : glyphs.length;
  const count = (label: string, hits: number): string =>
    query === '' ? label : `${label} (${hits})`;
  const recent = props.recent ?? [];
  return (
    <Stack
      gap="xs"
      className="rumo-icon-choices"
      tabIndex={compact ? -1 : undefined}
      data-autofocus={compact ? '' : undefined}
    >
      <TextInput
        size="xs"
        aria-label="Search icons"
        placeholder="Search icons"
        value={search}
        leftSection={
          <MagnifyingGlass size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
        }
        onChange={(event) => setSearch(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.preventDefault();
        }}
        data-autofocus={compact ? undefined : ''}
      />
      {recent.length === 0 ? null : (
        <Stack gap={4} role="group" aria-label="Recent icons">
          <Text size="xs" c="dimmed">
            Recent
          </Text>
          <SimpleGrid cols={6} spacing={4}>
            {recent.map((icon) => (
              <Tile key={icon} icon={icon} onChoose={props.onChoose} />
            ))}
          </SimpleGrid>
        </Stack>
      )}
      <SegmentedControl
        key={`${emojis.length}:${glyphs.length}`}
        fullWidth
        size="xs"
        aria-label="Kind of icon"
        value={tab}
        onChange={(next) => setTab(next === 'icons' ? 'icons' : 'emoji')}
        data={[
          { value: 'emoji', label: count('Emoji', emojis.length) },
          { value: 'icons', label: count('Icons', glyphs.length) },
        ]}
      />
      <div className="rumo-icon-grid" role="group" aria-label={tab === 'emoji' ? 'Emoji' : 'Icons'}>
        {shown === 0 ? (
          <Text size="xs" c="dimmed" role="status">
            No icons match
          </Text>
        ) : (
          <SimpleGrid cols={6} spacing={4}>
            {tab === 'emoji'
              ? emojis.map((icon) => <Tile key={icon} icon={icon} onChoose={props.onChoose} />)
              : glyphs.map((entry) => (
                  <Tile
                    key={entry.name}
                    icon={phosphorIcon(entry.name)}
                    onChoose={props.onChoose}
                  />
                ))}
          </SimpleGrid>
        )}
      </div>
      {tab === 'emoji' ? <OtherEmoji onChoose={props.onChoose} /> : null}
      <Group justify="flex-end">
        <Button size="compact-xs" variant="subtle" onClick={() => props.onChoose('')}>
          No icon
        </Button>
      </Group>
    </Stack>
  );
}
