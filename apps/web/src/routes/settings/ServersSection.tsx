import { Button } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { useRef, type ReactNode } from 'react';

import { HardDrives } from '../../components/icons.js';
import { ServersDialog } from '../../servers-dialog/index.js';

const ICON = 'var(--rumo-icon-md)';

export function ServersSection(): ReactNode {
  const [opened, dialog] = useDisclosure(false);
  const manage = useRef<HTMLButtonElement>(null);
  return (
    <section className="rumo-settings-section" aria-labelledby="rumo-machines-servers">
      <div className="rumo-settings-section-head">
        <HardDrives size={ICON} weight="bold" aria-hidden="true" />
        <h2 id="rumo-machines-servers">Servers</h2>
      </div>
      <p className="rumo-settings-note">The servers this browser connects to.</p>
      <div className="rumo-settings-section-actions">
        <Button
          ref={manage}
          variant="default"
          color="var(--rumo-accent-text)"
          leftSection={<HardDrives size={ICON} weight="bold" aria-hidden="true" />}
          onClick={dialog.open}
        >
          Manage servers…
        </Button>
      </div>
      <ServersDialog
        opened={opened}
        onClose={dialog.close}
        onClosed={() => manage.current?.focus()}
      />
    </section>
  );
}
