import { VisuallyHidden } from '@mantine/core';
import type { ReactNode } from 'react';
import { NavLink } from 'react-router';

import { useGuardedClick } from '../../components/index.js';
import { CaretRight, WarningCircle } from '../../components/icons.js';
import { useMachinePresence } from '../../components/machines/index.js';
import { useServers } from '../../servers/index.js';
import { PART_VERSION } from '../../version.js';
import {
  SETTINGS_GROUPS,
  SETTINGS_SECTIONS,
  settingsHref,
  type SettingsSection,
} from './settings-sections.js';

function useNeedAction(): number {
  const { machines } = useMachinePresence();
  return (machines ?? []).filter((entry) => entry.machine.clientStatus !== 'current').length;
}

function useVersionsLine(): string {
  const { active, connectionOf } = useServers();
  const view = active === null ? null : connectionOf(active.id);
  const server = view !== null && 'server' in view ? view.server.server.version : null;
  return server === null ? `Client ${PART_VERSION}` : `Client ${PART_VERSION}, server ${server}`;
}

function NeedAction(props: { readonly count: number }): ReactNode {
  if (props.count <= 0) return null;
  return (
    <>
      <span className="rumo-settings-count" aria-hidden="true">
        <WarningCircle size="var(--rumo-icon-sm)" weight="fill" aria-hidden="true" />
        {props.count}
      </span>
      <VisuallyHidden>{`, ${props.count} need attention`}</VisuallyHidden>
    </>
  );
}

function Row(props: {
  readonly section: SettingsSection;
  readonly index: boolean;
  readonly versions: string;
  readonly attention: number;
}): ReactNode {
  const { section, index, versions, attention } = props;
  const guarded = useGuardedClick();
  const Glyph = section.icon;
  const to = settingsHref(section);
  const blurb = section.path === 'versions' ? versions : section.blurb;
  return (
    <NavLink
      to={to}
      className={index ? 'rumo-settings-row' : 'rumo-settings-link'}
      onClick={guarded(to)}
    >
      {({ isActive }) => (
        <>
          <Glyph
            size={index ? 'var(--rumo-icon-lg)' : 'var(--rumo-icon-md)'}
            weight={isActive ? 'fill' : 'bold'}
            aria-hidden="true"
          />
          <span className="rumo-settings-row-text">
            <span className="rumo-settings-row-label">{section.label}</span>
            {index ? <span className="rumo-settings-row-blurb">{blurb}</span> : null}
          </span>
          {section.path === 'machines' ? <NeedAction count={attention} /> : null}
          {index ? (
            <CaretRight size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
          ) : null}
        </>
      )}
    </NavLink>
  );
}

export function SettingsNav(props: { readonly variant?: 'side' | 'index' }): ReactNode {
  const index = props.variant === 'index';
  const versions = useVersionsLine();
  const attention = useNeedAction();
  return (
    <nav
      className="rumo-settings-nav"
      data-variant={index ? 'index' : 'side'}
      aria-label="Settings"
    >
      {index ? (
        <h1 className="rumo-settings-title">Settings</h1>
      ) : (
        <p className="rumo-settings-title">Settings</p>
      )}
      {SETTINGS_GROUPS.map((group) => (
        <section key={group} className="rumo-settings-group" aria-label={group}>
          <h2 className="rumo-settings-group-label">{group}</h2>
          <div className="rumo-settings-group-rows">
            {SETTINGS_SECTIONS.filter((section) => section.group === group).map((section) => (
              <Row
                key={section.path}
                section={section}
                index={index}
                versions={versions}
                attention={attention}
              />
            ))}
          </div>
        </section>
      ))}
      {index ? null : <p className="rumo-settings-versions">{versions}</p>}
    </nav>
  );
}
