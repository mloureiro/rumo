import { Button, Group, Modal, Stack, Text } from '@mantine/core';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

import { ArrowsClockwise, Plus, X } from '../components/icons.js';
import { usePhone } from '../components/layout-tier.js';
import { Notice } from '../components/Notice.js';
import { useServers } from '../servers/index.js';
import { AddServerDialog } from './AddServerDialog.js';
import { ServerRow, type RowNotice } from './ServerRow.js';
import './servers-dialog.css';

const ICON = 'var(--rumo-icon-md)';
const DISMISS = 'button[aria-label^="Dismiss message"]';

interface ServerNotice {
  readonly serverId: string;
  readonly notice: RowNotice;
}

function withNotice(
  previous: readonly ServerNotice[],
  entry: ServerNotice,
): readonly ServerNotice[] {
  return previous.some((held) => held.serverId === entry.serverId)
    ? previous.map((held) => (held.serverId === entry.serverId ? entry : held))
    : [...previous, entry];
}

function DialogNotice(props: {
  readonly notice: RowNotice;
  readonly index: number;
  readonly onDismiss: (button: HTMLElement) => void;
}): ReactNode {
  const { notice, index } = props;
  const element = useRef<HTMLDivElement>(null);
  const dismiss = useRef<HTMLButtonElement>(null);
  const hadRetry = useRef(notice.retry !== undefined);
  useEffect(() => {
    element.current?.scrollIntoView?.({ block: 'nearest' });
    const lostRetry = hadRetry.current && notice.retry === undefined;
    hadRetry.current = notice.retry !== undefined;
    const focus = document.activeElement;
    if (lostRetry && (focus === null || focus === document.body)) dismiss.current?.focus();
  }, [notice]);
  return (
    <div ref={element}>
      <Notice
        tone={notice.tone}
        action={
          <Group gap="xs" wrap="nowrap">
            <Button
              ref={dismiss}
              size="compact-xs"
              variant="subtle"
              aria-label={`Dismiss message ${index + 1}`}
              leftSection={<X size={ICON} weight="bold" aria-hidden="true" />}
              onClick={(event) => props.onDismiss(event.currentTarget)}
            >
              Dismiss
            </Button>
            {notice.retry === undefined ? null : (
              <Button
                size="compact-xs"
                variant="default"
                leftSection={<ArrowsClockwise size={ICON} weight="bold" aria-hidden="true" />}
                onClick={notice.retry}
              >
                Retry
              </Button>
            )}
          </Group>
        }
      >
        {notice.text}
      </Notice>
    </div>
  );
}

export function ServersDialog(props: {
  readonly opened: boolean;
  readonly onClose: () => void;
  readonly onClosed?: () => void;
}): ReactNode {
  const { servers, select } = useServers();
  const [adding, setAdding] = useState(false);
  const [notices, setNotices] = useState<readonly ServerNotice[]>([]);
  const phone = usePhone();
  const heading = useRef<HTMLSpanElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const dismissedAt = useRef<number | null>(null);

  // A passive effect still pending from the last message would use up the position of a new dismissal.
  useLayoutEffect(() => {
    const position = dismissedAt.current;
    if (position === null) return;
    dismissedAt.current = null;
    const buttons = panel.current?.querySelectorAll<HTMLElement>(DISMISS) ?? [];
    (buttons[position] ?? buttons[position - 1] ?? heading.current)?.focus();
  }, [notices]);

  const dismiss = (serverId: string, index: number, button: HTMLElement): void => {
    if (document.activeElement === button) dismissedAt.current = index;
    setNotices((previous) => previous.filter((held) => held.serverId !== serverId));
  };

  return (
    <>
      <Modal
        opened={props.opened}
        onClose={props.onClose}
        {...(props.onClosed === undefined ? {} : { onExitTransitionEnd: props.onClosed })}
        title={
          <span ref={heading} tabIndex={-1}>
            Servers
          </span>
        }
        size="lg"
        fullScreen={phone}
        className="rumo-servers-dialog"
        closeOnEscape={!adding}
      >
        <Stack gap="sm">
          {notices.length === 0 ? null : (
            <Stack
              ref={panel}
              gap={4}
              style={{
                position: 'sticky',
                top: 0,
                zIndex: 2,
                background: 'var(--mantine-color-body)',
              }}
            >
              {notices.map(({ serverId, notice }, index) => (
                <DialogNotice
                  key={serverId}
                  notice={notice}
                  index={index}
                  onDismiss={(button) => dismiss(serverId, index, button)}
                />
              ))}
            </Stack>
          )}
          {servers.length === 0 ? (
            <Text c="dimmed" size="sm">
              No servers yet. Add one to get started.
            </Text>
          ) : (
            <Stack component="ul" aria-label="Servers" gap="sm" p={0} m={0}>
              {servers.map((server) => (
                <ServerRow
                  key={server.id}
                  server={server}
                  onOpen={() => {
                    select(server.id);
                    props.onClose();
                  }}
                  onNotice={(notice) =>
                    setNotices((previous) => withNotice(previous, { serverId: server.id, notice }))
                  }
                />
              ))}
            </Stack>
          )}
          <Group justify="flex-end">
            <Button
              variant="default"
              leftSection={<Plus size={ICON} weight="bold" aria-hidden="true" />}
              onClick={() => setAdding(true)}
            >
              Add server
            </Button>
          </Group>
        </Stack>
      </Modal>
      <AddServerDialog
        opened={props.opened && adding}
        onClose={() => setAdding(false)}
        onAdded={() => setNotices([])}
      />
    </>
  );
}
