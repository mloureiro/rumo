import { Button } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import type { ReactNode } from 'react';

import { ServersDialog } from '../servers-dialog/index.js';
import { HardDrives } from './icons.js';
import './gate.css';

export function ServersButton(): ReactNode {
  const [opened, dialog] = useDisclosure(false);
  return (
    <>
      <Button
        variant="subtle"
        color="var(--rumo-text)"
        className="rumo-gate-servers"
        leftSection={<HardDrives size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
        onClick={dialog.open}
      >
        Servers…
      </Button>
      <ServersDialog opened={opened} onClose={dialog.close} />
    </>
  );
}
