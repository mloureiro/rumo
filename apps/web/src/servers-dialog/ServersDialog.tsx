import { Button, Group, Modal, Stack, Text } from '@mantine/core';
import { useEffect, useRef, useState, type ReactNode } from 'react';

import { ArrowsClockwise, Plus, X } from '../components/icons.js';
import { usePhone } from '../components/layout-tier.js';
import { Notice } from '../components/Notice.js';
import { useServers } from '../servers/index.js';
import { AddServerDialog } from './AddServerDialog.js';
import { ServerRow, type RowNotice } from './ServerRow.js';
import './servers-dialog.css';

const ICON = 'var(--rumo-icon-md)';

function DialogNotice(props: {
  readonly notice: RowNotice;
  readonly index: number;
  readonly onDismiss: () => void;
}): ReactNode {
  const { notice, index } = props;
  const element = useRef<HTMLDivElement>(null);
  useEffect(() => {
    element.current?.scrollIntoView?.({ block: 'nearest' });
  }, []);
  return (
    <div ref={element}>
      <Notice
        tone={notice.tone}
        action={
          <Group gap="xs" wrap="nowrap">
            <Button
              size="compact-xs"
              variant="subtle"
              aria-label={`Dismiss message ${index + 1}`}
              leftSection={<X size={ICON} weight="bold" aria-hidden="true" />}
              onClick={props.onDismiss}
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
  const [notices, setNotices] = useState<readonly RowNotice[]>([]);
  const phone = usePhone();

  return (
    <>
      <Modal
        opened={props.opened}
        onClose={props.onClose}
        {...(props.onClosed === undefined ? {} : { onExitTransitionEnd: props.onClosed })}
        title="Servers"
        size="lg"
        fullScreen={phone}
        className="rumo-servers-dialog"
        closeOnEscape={!adding}
      >
        <Stack gap="sm">
          {notices.length === 0 ? null : (
            <Stack
              gap={4}
              style={{
                position: 'sticky',
                top: 0,
                zIndex: 2,
                background: 'var(--mantine-color-body)',
              }}
            >
              {notices.map((notice, index) => (
                <DialogNotice
                  key={`${index}:${notice.text}`}
                  notice={notice}
                  index={index}
                  onDismiss={() =>
                    setNotices((previous) => previous.filter((_, at) => at !== index))
                  }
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
                  onNotice={(notice) => setNotices((previous) => [...previous, notice])}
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
