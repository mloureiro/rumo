import { TextInput } from '@mantine/core';
import type { ReactNode } from 'react';

import { Plus } from '../components/icons.js';
import { IconPicker } from './IconPicker.js';
import { titleFromPrompt } from './new-task-model.js';

export function TitleRow(props: {
  readonly icon: string;
  readonly recentIcons: readonly string[];
  readonly title: string;
  readonly prompt: string;
  readonly onIcon: (icon: string) => void;
  readonly onTitle: (title: string) => void;
}): ReactNode {
  return (
    <div className="rumo-new-task-title rumo-title-row">
      <IconPicker
        value={props.icon}
        recent={props.recentIcons}
        empty={<Plus size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
        onChange={props.onIcon}
      />
      <TextInput
        label="Title (optional)"
        classNames={{ label: 'rumo-new-task-hidden-label' }}
        placeholder={titleFromPrompt(props.prompt) || 'First line of the prompt'}
        value={props.title}
        onChange={(event) => props.onTitle(event.currentTarget.value)}
      />
    </div>
  );
}
