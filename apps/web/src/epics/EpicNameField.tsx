import { Button } from '@mantine/core';
import { useEffect, useRef, useState, type ReactNode } from 'react';

import { Check, Stack } from '../components/icons.js';
import { IconPicker } from '../new-task/IconPicker.js';
import '../new-task/new-task.css';
import { useRecentIcons } from '../pages/index.js';
import type { EpicEntry } from './fetch-epics.js';
import type { EpicChanges } from './use-epics.js';

export function EpicNameField(props: {
  readonly epic: EpicEntry;
  readonly saving: boolean;
  readonly silent: boolean;
  readonly describedBy: string | undefined;
  readonly onSave: (changes: EpicChanges) => Promise<void>;
  readonly onCancel: () => void;
}): ReactNode {
  const { epic, saving } = props;
  const [before] = useState(() => ({ name: epic.label, icon: epic.icon ?? '' }));
  const [name, setName] = useState(before.name);
  const [icon, setIcon] = useState(before.icon);
  const recentIcons = useRecentIcons();
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, []);
  const trimmed = name.trim();
  const save = async (): Promise<void> => {
    if (saving || props.silent || trimmed === '') return;
    const changes: EpicChanges = {
      ...(trimmed === before.name ? {} : { name: trimmed }),
      ...(icon === before.icon ? {} : { icon: icon === '' ? null : icon }),
    };
    if (changes.name === undefined && changes.icon === undefined) {
      props.onCancel();
      return;
    }
    await props.onSave(changes);
    field.current?.focus();
  };
  return (
    <div
      className="rumo-epic-edit"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || saving) return;
        const target = event.target as Element;
        if (target.closest('[aria-expanded="true"], .rumo-icon-picker') !== null) return;
        event.stopPropagation();
        props.onCancel();
      }}
    >
      <IconPicker
        value={icon}
        name={before.name}
        recent={recentIcons.icons}
        empty={<Stack size="var(--rumo-icon-lg)" weight="bold" aria-hidden="true" />}
        onChange={(next) => {
          setIcon(next);
          if (next !== '') recentIcons.record(next);
        }}
      />
      <form
        className="rumo-epic-form"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <input
          ref={field}
          className="rumo-epic-input"
          aria-label="Epic name"
          value={name}
          readOnly={saving}
          onChange={(event) => setName(event.currentTarget.value)}
        />
        <Button
          variant="subtle"
          color="var(--rumo-text)"
          size="compact-sm"
          disabled={saving}
          onClick={props.onCancel}
        >
          Cancel
        </Button>
        <Button
          type="submit"
          size="compact-sm"
          leftSection={<Check size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
          loading={saving}
          disabled={trimmed === '' || props.silent}
          aria-describedby={props.describedBy}
        >
          Save
        </Button>
      </form>
    </div>
  );
}
