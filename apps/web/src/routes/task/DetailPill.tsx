import { Combobox, useCombobox } from '@mantine/core';
import { useId, type ReactNode } from 'react';

import { CaretDown, Check, CircleNotch } from '../../components/icons.js';
import { usePhone } from '../../components/layout-tier.js';
import { optionLabel, type PillOption } from './details-model.js';

const ICON = 'var(--rumo-icon-md)';

export function DetailPill(props: {
  readonly label: string;
  readonly value: string;
  readonly options: readonly PillOption[];
  readonly onPick: (value: string) => void;
  readonly disabled?: boolean;
  readonly saving?: boolean;
  readonly icon?: (value: string) => ReactNode;
  readonly tone?: (value: string) => string | undefined;
}): ReactNode {
  const { label, value, options, onPick, disabled = false, saving = false, icon, tone } = props;
  const phone = usePhone();
  const listId = useId();
  const combobox = useCombobox({
    onDropdownOpen: () => combobox.updateSelectedOptionIndex('active'),
    onDropdownClose: () => combobox.resetSelectedOption(),
  });
  const shown = optionLabel(options, value);
  return (
    <Combobox
      store={combobox}
      width={phone ? 'calc(100vw - 32px)' : 'max-content'}
      position="bottom-start"
      onOptionSubmit={(next) => {
        combobox.closeDropdown();
        if (next !== value) onPick(next);
      }}
    >
      <Combobox.Target withAriaAttributes={false}>
        <button
          type="button"
          className="rumo-task-pill"
          role="combobox"
          aria-label={`${label}: ${shown}`}
          aria-haspopup="listbox"
          aria-expanded={combobox.dropdownOpened}
          aria-controls={listId}
          data-tone={tone?.(value)}
          data-mantine-stop-propagation={combobox.dropdownOpened ? 'true' : undefined}
          disabled={disabled}
          aria-disabled={saving ? true : undefined}
          onClick={() => {
            if (!saving) combobox.toggleDropdown();
          }}
        >
          {icon?.(value)}
          <span className="rumo-task-pill-text">{shown}</span>
          <span className="rumo-task-pill-end" data-saving={saving ? '' : undefined}>
            <CaretDown
              className="rumo-task-caret"
              size="var(--rumo-icon-sm)"
              weight="bold"
              aria-hidden="true"
            />
            {saving ? (
              <CircleNotch
                className="rumo-task-spinner"
                size="var(--rumo-icon-sm)"
                weight="bold"
                aria-hidden="true"
              />
            ) : null}
          </span>
        </button>
      </Combobox.Target>
      <Combobox.Dropdown className="rumo-task-menu">
        <Combobox.Options id={listId} aria-label={label}>
          {options.map((option) => (
            <Combobox.Option
              key={option.value}
              value={option.value}
              active={option.value === value}
              aria-selected={option.value === value}
              className="rumo-task-option"
            >
              {icon?.(option.value)}
              <span className="rumo-task-option-text">{option.label}</span>
              {option.value === value ? (
                <Check size={ICON} weight="bold" aria-hidden="true" />
              ) : null}
            </Combobox.Option>
          ))}
        </Combobox.Options>
      </Combobox.Dropdown>
    </Combobox>
  );
}
