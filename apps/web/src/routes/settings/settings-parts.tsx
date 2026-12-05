import { ActionIcon, Button, Group, Menu, Modal, Stack } from '@mantine/core';
import type { Icon } from '@phosphor-icons/react';
import type { FormEvent, ReactNode } from 'react';

import { DANGER_MENU_ITEM } from '../../components/danger-menu-item.js';
import {
  ArrowsClockwise,
  CheckCircle,
  DotsThree,
  Info,
  WarningCircle,
} from '../../components/icons.js';
import { useCompactShell, usePhone } from '../../components/index.js';

const ICON = 'var(--rumo-icon-md)';

export type NoticeTone = 'danger' | 'ok' | 'warn' | 'info';

const NOTICE_ICON: Readonly<Record<NoticeTone, Icon>> = {
  danger: WarningCircle,
  warn: WarningCircle,
  ok: CheckCircle,
  info: Info,
};

export function SettingsNotice(props: {
  readonly tone: NoticeTone;
  readonly children: ReactNode;
  readonly action?: ReactNode;
}): ReactNode {
  const Glyph = NOTICE_ICON[props.tone];
  return (
    <div
      className="rumo-settings-alert"
      data-tone={props.tone}
      role={props.tone === 'danger' ? 'alert' : 'status'}
    >
      <Glyph size={ICON} weight="fill" aria-hidden="true" />
      <div className="rumo-settings-alert-text">{props.children}</div>
      {props.action}
    </div>
  );
}

export function RetryButton(props: { readonly onClick: () => void }): ReactNode {
  return (
    <Button
      variant="default"
      size="compact-sm"
      leftSection={<ArrowsClockwise size={ICON} weight="bold" aria-hidden="true" />}
      onClick={props.onClick}
    >
      Try again
    </Button>
  );
}

export function LoadFailed(props: {
  readonly children: ReactNode;
  readonly onRetry: () => void;
}): ReactNode {
  return (
    <SettingsNotice tone="danger" action={<RetryButton onClick={props.onRetry} />}>
      {props.children}
    </SettingsNotice>
  );
}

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
  readonly icon: Icon;
  readonly title: string;
  readonly action?: ReactNode;
  readonly help?: ReactNode;
  readonly children?: ReactNode;
}): ReactNode {
  const Glyph = props.icon;
  return (
    <section className="rumo-settings-section" aria-labelledby={props.id}>
      <div className="rumo-settings-section-head">
        <Glyph size={ICON} weight="bold" aria-hidden="true" />
        <h2 id={props.id}>{props.title}</h2>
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

export function RowAction(props: {
  readonly name: string;
  readonly label: string;
  readonly icon: ReactNode;
  readonly onClick: () => void;
}): ReactNode {
  const compact = useCompactShell();
  if (compact) {
    return (
      <Menu position="bottom-end" width={200}>
        <Menu.Target>
          <ActionIcon
            variant="subtle"
            color="var(--rumo-text-muted)"
            size={44}
            aria-label={`Actions of ${props.name}`}
          >
            <DotsThree size={ICON} weight="bold" aria-hidden="true" />
          </ActionIcon>
        </Menu.Target>
        <Menu.Dropdown>
          <Menu.Item {...DANGER_MENU_ITEM} leftSection={props.icon} onClick={props.onClick}>
            {props.label}
          </Menu.Item>
        </Menu.Dropdown>
      </Menu>
    );
  }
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

export function SheetBar(props: {
  readonly title: string;
  readonly onClose: () => void;
}): ReactNode {
  return (
    <div className="rumo-sheet-bar">
      <Button variant="subtle" onClick={props.onClose}>
        Cancel
      </Button>
      <span className="rumo-sheet-title">{props.title}</span>
    </div>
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
