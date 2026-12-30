import { Button, Modal } from '@mantine/core';
import type { Icon } from '@phosphor-icons/react';
import type { FormEvent, ReactNode } from 'react';

import { DialogBody, DialogFoot, useDialogFrame } from '../../components/DialogFrame.js';
import { Info } from '../../components/icons.js';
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

const FORM_WIDTH = 520;

export function FormModal(props: {
  readonly opened: boolean;
  readonly onClose: () => void;
  readonly title: string;
  readonly onSubmit: (event: FormEvent) => void;
  readonly fields: ReactNode;
  readonly notes?: ReactNode;
  readonly footer: ReactNode;
}): ReactNode {
  const frame = useDialogFrame(FORM_WIDTH);
  return (
    <Modal opened={props.opened} onClose={props.onClose} title={props.title} {...frame}>
      <form onSubmit={props.onSubmit} className="rumo-dialog-form">
        <DialogBody>{props.fields}</DialogBody>
        <DialogFoot notes={props.notes}>
          <Button variant="subtle" color="var(--rumo-text)" onClick={props.onClose}>
            Cancel
          </Button>
          {props.footer}
        </DialogFoot>
      </form>
    </Modal>
  );
}
