import { Button, Group, Modal, Stack } from '@mantine/core';
import type { Icon } from '@phosphor-icons/react';
import type { FormEvent, ReactNode } from 'react';

import { Info } from '../../components/icons.js';
import { SheetBar, usePhone } from '../../components/index.js';
import { SCOPE_TAGS, type SettingsScope } from './settings-sections.js';

const ICON = 'var(--rumo-icon-md)';

export function Unavailable(props: {
  readonly icon?: Icon;
  readonly children: ReactNode;
}): ReactNode {
  const Glyph = props.icon ?? Info;
  return (
    <p className="rumo-settings-unavailable">
      <Glyph size={ICON} weight="bold" aria-hidden="true" />
      <span>{props.children}</span>
    </p>
  );
}

export function SettingsSection(props: {
  readonly id: string;
  readonly icon?: Icon;
  readonly title: string;
  readonly count?: number;
  readonly scope?: SettingsScope;
  readonly action?: ReactNode;
  readonly help?: ReactNode;
  readonly children?: ReactNode;
}): ReactNode {
  const Glyph = props.icon;
  const tag = props.scope === undefined ? null : SCOPE_TAGS[props.scope];
  return (
    <section className="rumo-settings-section rumo-settings-card" aria-labelledby={props.id}>
      <div className="rumo-settings-section-head">
        {Glyph === undefined ? null : <Glyph size={ICON} weight="bold" aria-hidden="true" />}
        <h2 id={props.id}>{props.title}</h2>
        {props.count === undefined || props.count === 0 ? null : (
          <span className="rumo-settings-count-text">{props.count}</span>
        )}
        {tag === null ? null : (
          <span className="rumo-settings-scope">
            <tag.icon size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
            {tag.text}
          </span>
        )}
        {props.action === undefined ? null : (
          <span className="rumo-settings-section-action">{props.action}</span>
        )}
      </div>
      {props.help === undefined ? null : <p className="rumo-settings-note">{props.help}</p>}
      {props.children}
    </section>
  );
}

export function SettingsRows(props: {
  readonly label: string;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <ul className="rumo-settings-rows" aria-label={props.label}>
      {props.children}
    </ul>
  );
}

export function SettingsRow(props: {
  readonly label: string;
  readonly lead?: Icon;
  readonly title: string;
  readonly badges?: ReactNode;
  readonly meta?: readonly string[];
  readonly children?: ReactNode;
  readonly end?: ReactNode;
}): ReactNode {
  const Lead = props.lead;
  return (
    <li className="rumo-settings-row-item" aria-label={props.label}>
      {Lead === undefined ? null : (
        <Lead size="var(--rumo-icon-lg)" weight="bold" aria-hidden="true" />
      )}
      <div className="rumo-settings-row-body">
        <div className="rumo-settings-row-head">
          <span className="rumo-settings-row-title">{props.title}</span>
          {props.badges}
        </div>
        {props.meta === undefined || props.meta.length === 0 ? null : (
          <span className="rumo-settings-row-meta">
            {props.meta.map((part) => (
              <span key={part}>{part}</span>
            ))}
          </span>
        )}
        {props.children}
      </div>
      {props.end}
    </li>
  );
}

export function DangerButton(props: {
  readonly label: string;
  readonly icon: ReactNode;
  readonly onClick: () => void;
}): ReactNode {
  return (
    <Button
      variant="subtle"
      color="var(--rumo-danger)"
      leftSection={props.icon}
      onClick={props.onClick}
    >
      {props.label}
    </Button>
  );
}

export function FormModal(props: {
  readonly opened: boolean;
  readonly onClose: () => void;
  readonly title: string;
  readonly onSubmit: (event: FormEvent) => void;
  readonly fields: ReactNode;
  readonly footer: ReactNode;
}): ReactNode {
  const sheet = usePhone();
  return (
    <Modal
      opened={props.opened}
      onClose={props.onClose}
      {...(sheet
        ? { fullScreen: true, withCloseButton: false }
        : { title: props.title, centered: true })}
      classNames={sheet ? { content: 'rumo-sheet', body: 'rumo-sheet-body' } : {}}
    >
      <form onSubmit={props.onSubmit} className={sheet ? 'rumo-sheet-form' : undefined}>
        {sheet ? <SheetBar title={props.title} onClose={props.onClose} /> : null}
        <Stack className={sheet ? 'rumo-sheet-fields' : undefined}>{props.fields}</Stack>
        <Group justify="flex-end" className={sheet ? 'rumo-sheet-footer' : 'rumo-form-footer'}>
          {sheet ? null : (
            <Button variant="subtle" color="var(--rumo-text)" onClick={props.onClose}>
              Cancel
            </Button>
          )}
          {props.footer}
        </Group>
      </form>
    </Modal>
  );
}
