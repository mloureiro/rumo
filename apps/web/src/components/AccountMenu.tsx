import { ActionIcon, Button, Group, Menu, Text } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { useState, type ReactNode } from 'react';

import { LockMenuItem } from '../keys/index.js';
import { ServersDialog } from '../servers-dialog/index.js';
import { ColorSchemeItems } from './ColorSchemeItems.js';
import { CaretDown, HardDrives, Keyboard, UserCircle } from './icons.js';
import { useCompactShell } from './layout-tier.js';
import { ShortcutsPanel } from './ShortcutsPanel.js';
import { SignOutMenuItem } from './SignOutMenuItem.js';
import { useAccount } from './use-account.js';

export function AccountMenu(): ReactNode {
  const [serversOpened, servers] = useDisclosure(false);
  const [shortcutsOpened, shortcuts] = useDisclosure(false);
  const [menuOpened, setMenuOpened] = useState(false);
  const closeMenu = (): void => setMenuOpened(false);
  const { signedInTo, unlocked, blocked } = useAccount();
  const compact = useCompactShell();
  return (
    <>
      <Menu position="bottom-end" width={240} opened={menuOpened} onChange={setMenuOpened}>
        <Menu.Target>
          {compact ? (
            <ActionIcon variant="subtle" color="var(--rumo-text)" size={44} aria-label="Account">
              <UserCircle size="var(--rumo-icon-lg)" weight="bold" aria-hidden="true" />
            </ActionIcon>
          ) : (
            <Button variant="default" aria-label="Account" px="xs">
              <Group component="span" gap={4} wrap="nowrap">
                <UserCircle size="var(--rumo-icon-lg)" weight="bold" aria-hidden="true" />
                <CaretDown size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
              </Group>
            </Button>
          )}
        </Menu.Target>
        <Menu.Dropdown>
          {signedInTo === null ? null : (
            <Menu.Label>
              Signed in to{' '}
              <Text component="span" inherit fw={600} c="var(--rumo-text-strong)">
                {signedInTo.name}
              </Text>
            </Menu.Label>
          )}
          {blocked ? (
            <>
              <Menu.Item
                leftSection={
                  <HardDrives size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
                }
                onClick={servers.open}
              >
                Servers…
              </Menu.Item>
              <Menu.Divider />
            </>
          ) : null}
          <ColorSchemeItems />
          {compact ? null : (
            <>
              <Menu.Divider />
              <Menu.Item
                leftSection={
                  <Keyboard size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
                }
                onClick={shortcuts.open}
              >
                Keyboard shortcuts
              </Menu.Item>
            </>
          )}
          {unlocked || signedInTo !== null ? <Menu.Divider /> : null}
          {unlocked ? <LockMenuItem onDone={closeMenu} /> : null}
          {signedInTo === null ? null : <SignOutMenuItem onDone={closeMenu} />}
        </Menu.Dropdown>
      </Menu>
      <ServersDialog opened={serversOpened} onClose={servers.close} />
      <ShortcutsPanel opened={shortcutsOpened} onClose={shortcuts.close} />
    </>
  );
}
