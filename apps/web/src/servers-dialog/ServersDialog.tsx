import { Button, Modal } from '@mantine/core';
import { useRef, useState, type ReactNode } from 'react';

import { DialogBody, DialogFoot, useDialogFrame } from '../components/DialogFrame.js';
import { Plus } from '../components/icons.js';
import { useServers } from '../servers/index.js';
import { AddServerDialog } from './AddServerDialog.js';
import { ServerList, useServerNotices } from './ServerList.js';
import './servers-dialog.css';

const WIDTH = 620;
const ICON = 'var(--rumo-icon-md)';

export function ServersDialog(props: {
  readonly opened: boolean;
  readonly onClose: () => void;
}): ReactNode {
  const { select } = useServers();
  const [adding, setAdding] = useState(false);
  const frame = useDialogFrame(WIDTH);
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
        {...frame}
        className="rumo-servers-dialog"
        closeOnEscape={!adding}
      >
        <DialogBody>
          <ServerList
            notices={notices}
            onOpen={(server) => {
              select(server.id);
              props.onClose();
            }}
          />
        </DialogBody>
        <DialogFoot>
          <Button variant="subtle" color="var(--rumo-text)" data-autofocus onClick={props.onClose}>
            Close
          </Button>
          <Button
            variant="default"
            leftSection={<Plus size={ICON} weight="bold" aria-hidden="true" />}
            onClick={() => setAdding(true)}
          >
            Add server
          </Button>
        </DialogFoot>
      </Modal>
      <AddServerDialog
        opened={props.opened && adding}
        onClose={() => setAdding(false)}
        onAdded={notices.clear}
      />
    </>
  );
}
