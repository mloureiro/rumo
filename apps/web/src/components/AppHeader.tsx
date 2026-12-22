import { ActionIcon, Group } from '@mantine/core';
import { Fragment, useEffect, useRef, type ReactNode, type RefObject } from 'react';
import { Link, NavLink, useLocation } from 'react-router';

import { EpicMenu } from '../epics/index.js';
import { ProjectMenu } from '../projects/index.js';
import { ServerFilterSelect } from '../servers-dialog/index.js';
import { AccountMenu } from './AccountMenu.js';
import './app-header.css';
import { useDrilledHeader, type DrilledHeader } from './drilled-header.js';
import { CaretLeft, GearSix } from './icons.js';
import { useCompactShell } from './layout-tier.js';
import { NavCount } from './NavCount.js';
import { useNavCounts } from './nav-counts.js';
import { NAV_ITEMS, SETTINGS_PATH } from './nav-items.js';
import { NewTaskButton } from './new-task.js';
import { ProductMark } from './ProductMark.js';
import { useShellState } from './shell-state.js';

function NavLinks(): ReactNode {
  const counts = useNavCounts();
  return NAV_ITEMS.map((item) => {
    const Glyph = item.icon;
    return (
      <Fragment key={item.to}>
        {item.setApart === true ? <span className="rumo-nav-separator" aria-hidden="true" /> : null}
        <NavLink className="rumo-nav-link" to={item.to} end={item.to === '/'}>
          {({ isActive }) => (
            <>
              <Glyph
                size="var(--rumo-icon-md)"
                weight={isActive ? 'fill' : 'bold'}
                aria-hidden="true"
              />
              {item.label}
              {item.count === undefined ? null : (
                <NavCount
                  kind={item.count}
                  count={item.count === 'needs-me' ? counts.needsMe : counts.proposals}
                />
              )}
            </>
          )}
        </NavLink>
      </Fragment>
    );
  });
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

function DrilledTitle(props: { readonly header: DrilledHeader }): ReactNode {
  const { back, title } = props.header;
  return (
    <Group gap="xs" wrap="nowrap" style={{ minWidth: 0 }}>
      <Link className="rumo-drilled-back" to={back.to}>
        <CaretLeft size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
        {back.label}
      </Link>
      <h1 className="rumo-drilled-title">{title}</h1>
    </Group>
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
  const drilled = useDrilledHeader();
  const { reduced } = useShellState();
  const headerRef = useHeaderHeight();
  if (reduced) {
    return (
      <Group
        ref={headerRef}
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
      ref={headerRef}
      component="header"
      className="rumo-header"
      justify="space-between"
      wrap="nowrap"
      gap="xs"
      px="md"
      py={compact ? 'xs' : 0}
    >
      {compact && drilled !== null ? (
        <DrilledTitle header={drilled} />
      ) : compact ? (
        <Group gap="xs" wrap="nowrap" style={{ minWidth: 0 }}>
          <ProductMark compact />
          <ServerFilterSelect />
          <ProjectMenu />
          <EpicMenu />
        </Group>
      ) : (
        <Group gap="md" wrap="nowrap" align="stretch" style={{ alignSelf: 'stretch', minWidth: 0 }}>
          <Group gap="md" wrap="nowrap" style={{ minWidth: 0 }}>
            <ProductMark />
            <ServerFilterSelect />
            <ProjectMenu />
            <EpicMenu />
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
