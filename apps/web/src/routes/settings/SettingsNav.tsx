import type { ReactNode } from 'react';
import { NavLink } from 'react-router';

import { CaretRight } from '../../components/icons.js';
import { useMachinePresence } from '../../components/machines/index.js';
import { NavCount } from '../../components/NavCount.js';
import { useServers } from '../../servers/index.js';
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

function IndexValue(props: { readonly useValue: () => string | null }): ReactNode {
  const value = props.useValue();
  return value === null ? null : <span className="rumo-settings-row-value">{value}</span>;
}

function Row(props: {
  readonly section: SettingsSection;
  readonly index: boolean;
  readonly attention: number;
}): ReactNode {
  const { section, index, attention } = props;
  const Glyph = section.icon;
  const to = settingsHref(section);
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
  const { active } = useServers();
  return (
    <nav
      className="rumo-settings-nav"
      data-variant={index ? 'index' : 'side'}
      aria-label="Settings"
    >
      {index ? (
        <h1 className="rumo-settings-title">Settings</h1>
      ) : (
        <p className="rumo-settings-title">
          {active === null ? 'Settings' : `Settings · ${active.name}`}
        </p>
      )}
      {SETTINGS_GROUPS.map((group) => (
        <section key={group} className="rumo-settings-group" aria-label={group}>
          <h2 className="rumo-settings-group-label">{group}</h2>
          <div className="rumo-settings-group-rows">
            {SETTINGS_SECTIONS.filter((section) => section.group === group).map((section) => (
              <Row key={section.path} section={section} index={index} attention={attention} />
            ))}
          </div>
        </section>
      ))}
      {index ? null : <p className="rumo-settings-versions">{versions}</p>}
    </nav>
  );
}
