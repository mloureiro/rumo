import { Combobox, useCombobox, type ComboboxStore } from '@mantine/core';
import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';

import { STATUS_LOOKS } from '../badge-maps.js';
import { IconGlyph } from '../IconGlyph.js';
import { Plus, Smiley } from '../icons.js';
import { usePhone } from '../layout-tier.js';
import { usePickerTasks } from './picker-data.js';
import { pickerGroups, type PickerScope, type PickerTask } from './picker-model.js';
import './task-picker.css';

export const NO_OTHER_TASK = 'No other open task to wait for.';
export const LOADING_TASKS = 'Loading tasks…';
export const TASKS_FAILED = 'Tasks could not be loaded.';

const noMatch = (query: string): string => `No task matches "${query.trim()}".`;

function StatusGlyph(props: { readonly status: PickerTask['status'] }): ReactNode {
  const look = STATUS_LOOKS[props.status];
  return (
    <look.icon
      className="rumo-task-picker-status"
      data-status={props.status}
      size="var(--rumo-icon-sm)"
      weight={look.weight}
      role="img"
      aria-label={look.label}
    />
  );
}

function Panel(props: {
  readonly scope: PickerScope;
  readonly combobox: ComboboxStore;
  readonly listId: string;
}): ReactNode {
  const { scope, combobox, listId } = props;
  const { tasks, failed } = usePickerTasks();
  const [query, setQuery] = useState('');
  const groups = useMemo(
    () => (tasks === undefined ? [] : pickerGroups(tasks, scope, query)),
    [tasks, scope, query],
  );
  const order = groups.flatMap((group) => group.tasks.map((entry) => entry.id)).join(' ');

  useEffect(() => {
    const timer = window.setTimeout(
      () => combobox.searchRef.current?.focus({ preventScroll: true }),
      0,
    );
    return () => window.clearTimeout(timer);
  }, [combobox]);

  useEffect(() => {
    const { scrollX, scrollY } = window;
    combobox.selectFirstOption();
    window.scrollTo(scrollX, scrollY);
  }, [combobox, order]);

  const note =
    tasks === undefined
      ? failed
        ? TASKS_FAILED
        : LOADING_TASKS
      : groups.length > 0
        ? null
        : query.trim() === ''
          ? NO_OTHER_TASK
          : noMatch(query);

  return (
    <>
      <Combobox.Search
        classNames={{ input: 'rumo-task-picker-search' }}
        value={query}
        placeholder="Search tasks"
        aria-label="Search tasks"
        onChange={(event) => setQuery(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Tab') return;
          combobox.targetRef.current?.focus();
          combobox.closeDropdown();
          if (event.shiftKey) event.preventDefault();
        }}
      />
      <Combobox.Options id={listId} aria-label="Tasks" className="rumo-task-picker-list">
        {groups.map((group) => (
          <Combobox.Group
            key={group.key}
            label={group.label}
            classNames={{ group: 'rumo-task-picker-group', groupLabel: 'rumo-task-picker-heading' }}
          >
            {group.tasks.map((entry) => (
              <Combobox.Option
                key={entry.id}
                value={entry.id}
                title={entry.title}
                className="rumo-task-picker-option"
              >
                {entry.icon === null ? null : (
                  <span className="rumo-task-picker-emoji" aria-hidden="true">
                    <IconGlyph
                      value={entry.icon}
                      fallback={<Smiley size="1em" weight="bold" aria-hidden="true" />}
                    />
                  </span>
                )}
                <span className="rumo-task-picker-title">{entry.title}</span>
                <StatusGlyph status={entry.status} />
              </Combobox.Option>
            ))}
          </Combobox.Group>
        ))}
      </Combobox.Options>
      {note === null ? null : (
        <p className="rumo-task-picker-note" role="status">
          {note}
        </p>
      )}
    </>
  );
}

export function TaskPicker(props: {
  readonly scope: PickerScope;
  readonly onPick: (taskId: string, title: string) => void;
  readonly disabledReason: string | null;
  readonly reasonId?: string;
  readonly busy: boolean;
  readonly label?: string;
}): ReactNode {
  const { label, scope, onPick, disabledReason, reasonId, busy } = props;
  const inert = busy || disabledReason !== null;
  const phone = usePhone();
  const listId = useId();
  const [opening, setOpening] = useState(0);
  const combobox = useCombobox({
    onDropdownOpen: () => setOpening((count) => count + 1),
    onDropdownClose: () => {
      const searching = combobox.searchRef.current === document.activeElement;
      combobox.resetSelectedOption();
      if (searching) combobox.focusTarget();
    },
  });
  return (
    <Combobox
      store={combobox}
      width={phone ? 'calc(100vw - 32px)' : 340}
      position="bottom-start"
      onOptionSubmit={(taskId, option) => {
        combobox.closeDropdown();
        onPick(taskId, option.title ?? '');
      }}
    >
      <Combobox.Target withAriaAttributes={false} withKeyboardNavigation={!inert}>
        <button
          type="button"
          className="rumo-chip-add"
          aria-label={label === undefined ? 'Add task to wait for' : undefined}
          aria-haspopup="listbox"
          aria-expanded={combobox.dropdownOpened}
          aria-controls={combobox.dropdownOpened ? listId : undefined}
          aria-disabled={inert ? true : undefined}
          aria-describedby={disabledReason === null ? undefined : reasonId}
          title={disabledReason ?? undefined}
          data-mantine-stop-propagation={combobox.dropdownOpened ? 'true' : undefined}
          onClick={() => {
            if (!inert) combobox.toggleDropdown();
          }}
        >
          <Plus size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
          {label ?? 'Add'}
        </button>
      </Combobox.Target>
      <Combobox.Dropdown className="rumo-task-picker-menu">
        <Panel key={opening} scope={scope} combobox={combobox} listId={listId} />
      </Combobox.Dropdown>
    </Combobox>
  );
}
