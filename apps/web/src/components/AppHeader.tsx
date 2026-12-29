import { ActionIcon, Group } from '@mantine/core';
import { useEffect, useRef, type ReactNode, type RefObject } from 'react';
import { Link, NavLink, matchPath, useLocation, useMatch } from 'react-router';

import { ScopeMenu } from '../scope/index.js';
import { TASK_ROUTE, backTarget } from '../tasks/task-origin.js';
import { AccountMenu } from './AccountMenu.js';
import './app-header.css';
import { ArrowLeft, GearSix } from './icons.js';
import { LastRead } from './LastRead.js';
import { useCompactShell, usePhone } from './layout-tier.js';
import { MULTI_SERVER_PATHS, NAV_ITEMS, SETTINGS_PATH } from './nav-items.js';
import { NewTaskButton } from './new-task.js';
import { ProductMark } from './ProductMark.js';
import { ServersButton } from './ServersButton.js';
import { useServers } from '../servers/index.js';
import { useShellState } from './shell-state.js';

function NavLinks(): ReactNode {
  const { pathname } = useLocation();
  const onTask = matchPath(TASK_ROUTE, pathname) !== null;
  return NAV_ITEMS.map((item) => {
    const Glyph = item.icon;
    const board = item.to === '/';
    const here = matchPath({ path: item.to, end: board }, pathname) !== null;
    const current = here ? 'page' : board && onTask ? 'true' : undefined;
    return (
      <Link key={item.to} className="rumo-nav-link" to={item.to} aria-current={current}>
        <Glyph
          size="var(--rumo-icon-md)"
          weight={current === undefined ? 'bold' : 'fill'}
          aria-hidden="true"
        />
        {item.label}
      </Link>
    );
  });
}

function SettingsGear(): ReactNode {
  const current = useLocation().pathname.startsWith(SETTINGS_PATH);
  return (
    <ActionIcon
      component={NavLink}
      to={SETTINGS_PATH}
      variant="default"
      size="var(--rumo-control-h)"
      className="rumo-header-box"
      aria-label="Settings"
    >
      <GearSix size="var(--rumo-icon-md)" weight={current ? 'fill' : 'bold'} aria-hidden="true" />
    </ActionIcon>
  );
}

function TaskBack(): ReactNode {
  const back = backTarget(useLocation().state);
  return (
    <Link className="rumo-header-back" to={back.to} aria-label={`Back to ${back.name}`}>
      <ArrowLeft size="var(--rumo-icon-lg)" weight="bold" aria-hidden="true" />
    </Link>
  );
}

const HEADER_HEIGHT = '--rumo-header-height';

function useHeaderHeight(): RefObject<HTMLDivElement | null> {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const header = ref.current;
    if (header === null) return undefined;
    const root = document.documentElement;
    const publish = (): void => root.style.setProperty(HEADER_HEIGHT, `${header.offsetHeight}px`);
    const observer = new ResizeObserver(publish);
    observer.observe(header);
    publish();
    return () => {
      observer.disconnect();
      root.style.removeProperty(HEADER_HEIGHT);
    };
  }, []);
  return ref;
}

export function AppHeader(): ReactNode {
  const compact = useCompactShell();
  const phone = usePhone();
  const onTask = useMatch(TASK_ROUTE) !== null;
  const { pathname } = useLocation();
  const showsBoard = MULTI_SERVER_PATHS.includes(pathname);
  const { reduced } = useShellState();
  const { viewed } = useServers();
  const headerRef = useHeaderHeight();
  if (reduced) {
    return (
      <Group
        ref={headerRef}
        component="header"
        className="rumo-header"
        data-bare={showsBoard && viewed.length > 1 ? undefined : ''}
        justify="space-between"
        wrap="nowrap"
      >
        <ProductMark />
        <ServersButton />
        <AccountMenu />
      </Group>
    );
  }
  return (
    <Group
      ref={headerRef}
      component="header"
      className="rumo-header"
      justify="space-between"
      wrap="nowrap"
      gap="xs"
      data-phone={phone ? '' : undefined}
    >
      <div className="rumo-header-start">
        {phone && onTask ? <TaskBack /> : <ProductMark compact={compact} />}
        <ScopeMenu />
        {compact ? null : (
          <nav className="rumo-nav" aria-label="Main">
            <NavLinks />
          </nav>
        )}
      </div>
      <Group gap="xs" wrap="nowrap">
        {showsBoard && !phone ? <LastRead placement="header" /> : null}
        {compact ? null : <SettingsGear />}
        {phone ? null : <AccountMenu />}
        <NewTaskButton />
      </Group>
    </Group>
  );
}
