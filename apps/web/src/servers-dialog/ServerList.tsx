import { Button, Group, Stack, Text } from '@mantine/core';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';

import { ArrowsClockwise, X } from '../components/icons.js';
import { Notice } from '../components/Notice.js';
import { useServers, type ServerEntry } from '../servers/index.js';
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
    if ((lostRetry || notice.takeFocus === true) && (focus === null || focus === document.body))
      dismiss.current?.focus();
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

export interface ServerNotices {
  readonly held: readonly ServerNotice[];
  readonly panel: RefObject<HTMLDivElement | null>;
  put(serverId: string, notice: RowNotice): void;
  dismiss(serverId: string, index: number, button: HTMLElement): void;
  drop(serverId: string, takeFocus: boolean): void;
  clear(): void;
}

export function useServerNotices(fallback: RefObject<HTMLElement | null>): ServerNotices {
  const [held, setHeld] = useState<readonly ServerNotice[]>([]);
  const panel = useRef<HTMLDivElement>(null);
  const dismissedAt = useRef<number | null>(null);

  // A passive effect still pending from the last message would use up the position of a new dismissal.
  useLayoutEffect(() => {
    const position = dismissedAt.current;
    if (position === null) return;
    dismissedAt.current = null;
    const buttons = panel.current?.querySelectorAll<HTMLElement>(DISMISS) ?? [];
    (buttons[position] ?? buttons[position - 1] ?? fallback.current)?.focus();
  }, [held, fallback]);

  return {
    held,
    panel,
    put: (serverId, notice) => setHeld((previous) => withNotice(previous, { serverId, notice })),
    dismiss: (serverId, index, button) => {
      if (document.activeElement === button) dismissedAt.current = index;
      setHeld((previous) => previous.filter((entry) => entry.serverId !== serverId));
    },
    drop: (serverId, takeFocus) => {
      const focus = document.activeElement;
      const lost = focus === null || focus === document.body || panel.current?.contains(focus);
      if (takeFocus || lost === true) dismissedAt.current = 0;
      setHeld((previous) => previous.filter((entry) => entry.serverId !== serverId));
    },
    clear: () => setHeld([]),
  };
}

export function ServerList(props: {
  readonly notices: ServerNotices;
  readonly onOpen: (server: ServerEntry) => void;
  readonly announceRemoval?: (server: ServerEntry, message: string) => boolean;
}): ReactNode {
  const { notices } = props;
  const { servers } = useServers();
  return (
    <>
      {notices.held.length === 0 ? null : (
        <Stack
          ref={notices.panel}
          gap={4}
          style={{
            position: 'sticky',
            top: 0,
            zIndex: 2,
            background: 'var(--mantine-color-body)',
          }}
        >
          {notices.held.map(({ serverId, notice }, index) => (
            <DialogNotice
              key={serverId}
              notice={notice}
              index={index}
              onDismiss={(button) => notices.dismiss(serverId, index, button)}
            />
          ))}
        </Stack>
      )}
      {servers.length === 0 ? (
        <Text c="dimmed" size="sm">
          No servers yet. Add one to get started.
        </Text>
      ) : (
        <Stack
          component="ul"
          aria-label="Servers"
          className="rumo-servers-list"
          gap="sm"
          p={0}
          m={0}
        >
          {servers.map((server) => (
            <ServerRow
              key={server.id}
              server={server}
              onOpen={() => props.onOpen(server)}
              onNotice={(notice) => notices.put(server.id, notice)}
              onRemoved={(notice) => {
                if (props.announceRemoval?.(server, notice.text) === true)
                  notices.drop(server.id, notice.takeFocus === true);
                else notices.put(server.id, notice);
              }}
            />
          ))}
        </Stack>
      )}
    </>
  );
}
