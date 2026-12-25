import { Button } from '@mantine/core';
import { useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';

import { useToasts } from '../../components/index.js';
import { Plus } from '../../components/icons.js';
import { useServers } from '../../servers/index.js';
import { AddServerDialog, ServerList, useServerNotices } from '../../servers-dialog/index.js';

export function ServersPage(): ReactNode {
  const { active, select } = useServers();
  const toasts = useToasts();
  const navigate = useNavigate();
  const [adding, setAdding] = useState(false);
  const addButton = useRef<HTMLButtonElement>(null);
  const notices = useServerNotices(addButton);
  return (
    <div className="rumo-settings-block">
      <div className="rumo-settings-actions">
        <Button
          ref={addButton}
          variant="default"
          color="var(--rumo-accent-text)"
          leftSection={<Plus size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
          onClick={() => setAdding(true)}
        >
          Add server
        </Button>
      </div>
      <ServerList
        notices={notices}
        announceRemoval={(server, message) => {
          if (server.id !== active?.id) return false;
          toasts.push(message, 'brief', 'ok');
          return true;
        }}
        onOpen={(server) => {
          select(server.id);
          void navigate('/');
        }}
      />
      <AddServerDialog opened={adding} onClose={() => setAdding(false)} onAdded={notices.clear} />
    </div>
  );
}
