import { Button, Group, Modal, Stack } from '@mantine/core';
import { useRef, useState, type ReactNode } from 'react';

import { Plus } from '../components/icons.js';
import { usePhone } from '../components/layout-tier.js';
import { useServers } from '../servers/index.js';
import { AddServerDialog } from './AddServerDialog.js';
import { ServerList, useServerNotices } from './ServerList.js';
import './servers-dialog.css';

const ICON = 'var(--rumo-icon-md)';

export function ServersDialog(props: {
  readonly opened: boolean;
  readonly onClose: () => void;
}): ReactNode {
  const { select } = useServers();
  const [adding, setAdding] = useState(false);
  const phone = usePhone();
  const heading = useRef<HTMLSpanElement>(null);
  const notices = useServerNotices(heading);

  return (
    <>
      <Modal
        opened={props.opened}
        onClose={props.onClose}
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
          <ServerList
            notices={notices}
            onOpen={(server) => {
              select(server.id);
              props.onClose();
            }}
          />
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
        onAdded={notices.clear}
      />
    </>
  );
}
