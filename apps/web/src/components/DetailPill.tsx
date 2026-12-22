import { Combobox, useCombobox } from '@mantine/core';
import { useId, useRef, type ReactNode } from 'react';

import './confirm-and-pills.css';
import { CaretDown, Check, CircleNotch } from './icons.js';
import { usePhone } from './layout-tier.js';
import { optionLabel, type PillAction, type PillOption } from './pill-option.js';

const ICON = 'var(--rumo-icon-md)';
const ACTION_VALUE = 'pill-action';

export function DetailPill(props: {
  readonly label: string;
  readonly value: string;
  readonly options: readonly PillOption[];
  readonly onPick: (value: string) => void;
  readonly disabled?: boolean;
  readonly saving?: boolean;
  readonly icon?: (value: string) => ReactNode;
  readonly tone?: (value: string) => string | undefined;
  readonly action?: PillAction;
}): ReactNode {
  const {
    label,
    value,
    options,
    onPick,
    disabled = false,
    saving = false,
    icon,
    tone,
    action,
  } = props;
  const phone = usePhone();
  const listId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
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
        if (action !== undefined && next === ACTION_VALUE) {
          // WebKit leaves a clicked button unfocused, so a dialog opened here would return focus to the body.
          trigger.current?.focus();
          action.onPick();
        } else if (next !== value) onPick(next);
      }}
    >
      <Combobox.Target withAriaAttributes={false}>
        <button
          ref={trigger}
          type="button"
          className="rumo-detail-pill"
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
          <span className="rumo-detail-pill-text">{shown}</span>
          <span className="rumo-detail-pill-end" data-saving={saving ? '' : undefined}>
            <CaretDown
              className="rumo-detail-pill-caret"
              size="var(--rumo-icon-sm)"
              weight="bold"
              aria-hidden="true"
            />
            {saving ? (
              <CircleNotch
                className="rumo-detail-pill-spinner"
                size="var(--rumo-icon-sm)"
                weight="bold"
                aria-hidden="true"
              />
            ) : null}
          </span>
        </button>
      </Combobox.Target>
      <Combobox.Dropdown className="rumo-detail-pill-menu">
        <Combobox.Options id={listId} aria-label={label}>
          {options.map((option) => (
            <Combobox.Option
              key={option.value}
              value={option.value}
              active={option.value === value}
              aria-selected={option.value === value}
              className="rumo-detail-pill-option"
            >
              {icon?.(option.value)}
              <span className="rumo-detail-pill-option-text">{option.label}</span>
              {option.value === value ? (
                <Check size={ICON} weight="bold" aria-hidden="true" />
              ) : null}
            </Combobox.Option>
          ))}
          {action === undefined ? null : (
            <Combobox.Option
              value={ACTION_VALUE}
              className="rumo-detail-pill-option rumo-detail-pill-action"
            >
              {action.icon}
              <span className="rumo-detail-pill-option-text">
                {action.label}
                {action.hint === undefined ? null : (
                  <span className="rumo-detail-pill-hint">{action.hint}</span>
                )}
              </span>
            </Combobox.Option>
          )}
        </Combobox.Options>
      </Combobox.Dropdown>
    </Combobox>
  );
}
