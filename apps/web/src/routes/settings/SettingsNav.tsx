import type { ReactNode } from 'react';
import { NavLink } from 'react-router';

import { CaretRight } from '../../components/icons.js';
import { useCompactShell } from '../../components/index.js';
import { useMachinePresence } from '../../components/machines/index.js';
import { NavCount } from '../../components/NavCount.js';
import { shownAddress, useServers } from '../../servers/index.js';
import {
  SETTINGS_GROUPS,
  SETTINGS_SECTIONS,
  settingsHref,
  type SettingsSection,
} from './settings-sections.js';
import { useVersionsLine } from './versions-line.js';

function useNeedAction(): number {
  const { machines } = useMachinePresence();
  return (machines ?? []).filter((entry) => entry.machine.clientStatus !== 'current').length;
}

function IndexValue(props: { readonly useValue: () => ReactNode }): ReactNode {
  const value = props.useValue();
  return value === null ? null : <span className="rumo-settings-row-value">{value}</span>;
}

function Row(props: {
  readonly section: SettingsSection;
  readonly index: boolean;
  readonly columns: boolean;
  readonly attention: number;
}): ReactNode {
  const { section, index, columns, attention } = props;
  const Glyph = section.icon;
  const to = settingsHref(section);
  const count =
    section.path === 'machines' ? <NavCount kind="attention" count={attention} /> : null;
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
            {index ? <IndexValue useValue={section.useValue} /> : null}
            {columns ? count : null}
          </span>
          {columns ? null : count}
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
  const { active } = useServers();
  const compact = useCompactShell();
  const besideSideList = index && !compact;
  return (
    <nav
      className="rumo-settings-nav"
      data-variant={index ? 'index' : 'side'}
      data-columns={besideSideList ? '' : undefined}
      aria-label={besideSideList ? 'All pages' : 'Settings'}
    >
      {index ? (
        <div className="rumo-settings-index-head">
          <h1 className="rumo-settings-title">Settings</h1>
          {active !== null ? (
            <p className="rumo-settings-server">
              {active.name} · <span>{shownAddress(active.url)}</span>
            </p>
          ) : null}
        </div>
      ) : (
        <p className="rumo-settings-nav-title rumo-overline" data-size="lg">
          {active === null ? 'Settings' : `Settings · ${active.name}`}
        </p>
      )}
      {SETTINGS_GROUPS.map((group) => (
        <section key={group} className="rumo-settings-group" aria-label={group}>
          <h2
            className="rumo-settings-group-label rumo-overline"
            data-size={index ? 'lg' : undefined}
          >
            {group}
          </h2>
          <div className="rumo-settings-group-rows">
            {SETTINGS_SECTIONS.filter((section) => section.group === group).map((section) => (
              <Row
                key={section.path}
                section={section}
                index={index}
                columns={besideSideList}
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
