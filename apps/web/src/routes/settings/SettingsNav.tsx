import type { ReactNode } from 'react';
import { NavLink } from 'react-router';

import { CaretRight } from '../../components/icons.js';
import { useMachinePresence } from '../../components/machines/index.js';
import { NavCount } from '../../components/NavCount.js';
import { useServers } from '../../servers/index.js';
import { BUILD_COMMIT } from '../../build-info.js';
import { PART_VERSION } from '../../version.js';
import { versionLabel } from '../../version-label.js';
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
  const client = versionLabel(PART_VERSION, BUILD_COMMIT);
  if (view === null || !('server' in view)) return `Client ${client}`;
  const { server, commit } = view.server;
  return `Client ${client}, server ${versionLabel(server.version, commit)}`;
}

function Row(props: {
  readonly section: SettingsSection;
  readonly index: boolean;
  readonly versions: string;
  readonly attention: number;
}): ReactNode {
  const { section, index, versions, attention } = props;
  const Glyph = section.icon;
  const to = settingsHref(section);
  const blurb = section.path === 'versions' ? versions : section.blurb;
  return (
    <NavLink to={to} className={index ? 'rumo-settings-row' : 'rumo-settings-link'}>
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
          {section.path === 'machines' ? <NavCount kind="attention" count={attention} /> : null}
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
