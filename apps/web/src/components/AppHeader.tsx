import { ActionIcon, Anchor, Button, Drawer, Group, Stack } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import type { Icon } from '@phosphor-icons/react';
import { Fragment, type ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router';

import { ProjectFilterSelect, ProjectsNav, useProjects } from '../projects/index.js';
import { ServerFilterSelect } from '../servers-dialog/index.js';
import { AccountMenu } from './AccountMenu.js';
import './app-header.css';
import { Archive, GearSix, Kanban, Repeat, Tray } from './icons.js';
import { useCompactShell } from './layout-tier.js';
import { NewTaskButton } from './new-task.js';
import { ProductMark } from './ProductMark.js';
import { useShellState } from './shell-state.js';

interface NavItem {
  readonly to: string;
  readonly label: string;
  readonly icon: Icon;
  readonly setApart?: boolean;
}

export const NAV_ITEMS: readonly NavItem[] = [
  { to: '/', label: 'Board', icon: Kanban },
  { to: '/backlog', label: 'Backlog', icon: Tray },
  { to: '/closed', label: 'Closed', icon: Archive },
  { to: '/schedules', label: 'Schedules', icon: Repeat, setApart: true },
];

const SETTINGS_PATH = '/settings';

function NavLinks({ onNavigate }: { onNavigate?: () => void }): ReactNode {
  return NAV_ITEMS.map((item) => {
    const Glyph = item.icon;
    return (
      <Fragment key={item.to}>
        {item.setApart === true ? <span className="rumo-nav-separator" aria-hidden="true" /> : null}
        <NavLink className="rumo-nav-link" to={item.to} end={item.to === '/'} onClick={onNavigate}>
          {({ isActive }) => (
            <>
              <Glyph
                size="var(--rumo-icon-md)"
                weight={isActive ? 'fill' : 'bold'}
                aria-hidden="true"
              />
              {item.label}
            </>
          )}
        </NavLink>
      </Fragment>
    );
  });
}

function DrawerLinks({ onNavigate }: { onNavigate: () => void }): ReactNode {
  return [...NAV_ITEMS, { to: SETTINGS_PATH, label: 'Settings' }].map((item) => (
    <Anchor
      key={item.to}
      component={NavLink}
      to={item.to}
      end={item.to === '/'}
      onClick={onNavigate}
    >
      {item.label}
    </Anchor>
  ));
}

function SettingsGear(): ReactNode {
  const current = useLocation().pathname.startsWith(SETTINGS_PATH);
  return (
    <ActionIcon
      component={NavLink}
      to={SETTINGS_PATH}
      variant="subtle"
      color="var(--rumo-text)"
      size="lg"
      className="rumo-gear"
      aria-label="Settings"
    >
      <GearSix size="var(--rumo-icon-lg)" weight={current ? 'fill' : 'bold'} aria-hidden="true" />
    </ActionIcon>
  );
}

function CompactStart(): ReactNode {
  const projects = useProjects();
  const [menuOpen, { open, close }] = useDisclosure(false);
  return (
    <>
      <ProductMark compact />
      <Button variant="default" onClick={open}>
        Menu
      </Button>
      {projects === null ? null : (
        <Button variant="default" onClick={open}>
          Projects
        </Button>
      )}
      <Drawer opened={menuOpen} onClose={close} title="Menu">
        <Stack>
          <Stack component="nav" aria-label="Main">
            <DrawerLinks onNavigate={close} />
          </Stack>
          <ProjectsNav onNavigate={close} />
        </Stack>
      </Drawer>
      <ServerFilterSelect />
      <ProjectFilterSelect />
    </>
  );
}

export function AppHeader(): ReactNode {
  const compact = useCompactShell();
  const { reduced } = useShellState();
  if (reduced) {
    return (
      <Group
        component="header"
        className="rumo-header"
        justify="space-between"
        wrap="nowrap"
        px="md"
      >
        <ProductMark compact={compact} />
        <AccountMenu />
      </Group>
    );
  }
  return (
    <Group
      component="header"
      className="rumo-header"
      justify="space-between"
      wrap={compact ? 'wrap' : 'nowrap'}
      gap="xs"
      px="md"
      py={compact ? 'xs' : 0}
    >
      {compact ? (
        <Group gap="xs" wrap="wrap">
          <CompactStart />
        </Group>
      ) : (
        <Group gap="md" wrap="nowrap" align="stretch" style={{ alignSelf: 'stretch' }}>
          <Group gap="md" wrap="nowrap">
            <ProductMark />
            <ServerFilterSelect />
            <ProjectFilterSelect />
          </Group>
          <span className="rumo-nav-separator" aria-hidden="true" />
          <Group component="nav" aria-label="Main" gap={0} wrap="nowrap" align="stretch">
            <NavLinks />
          </Group>
        </Group>
      )}
      <Group gap="xs" wrap="nowrap">
        {compact ? null : <SettingsGear />}
        <AccountMenu />
        <NewTaskButton />
      </Group>
    </Group>
  );
}
