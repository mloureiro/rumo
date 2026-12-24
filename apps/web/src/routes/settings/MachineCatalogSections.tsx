import { useMemo, type ReactNode } from 'react';

import '../../components/chips.css';
import { ListBullets, TerminalWindow } from '../../components/icons.js';
import { LoadFailed, loadFailed } from '../../components/index.js';
import { useMachineCatalogs, type MachineCatalogs } from '../../components/machines/index.js';
import { catalogOf, type Catalog } from '../../tasks/catalog-model.js';
import { SettingsSection } from './settings-parts.js';

export const CATALOG_LOAD_FAILED = 'The skills and lanes could not be loaded.';
export const CATALOG_UNREADABLE = "This machine's catalog cannot be read here.";
export const NO_SKILLS_PUBLISHED = 'No skills published.';
export const NO_LANES_PUBLISHED = 'No lanes published.';

const NOTHING_PUBLISHED: Catalog = { skillGroups: [], lanes: [] };

type Shown = Catalog | 'loading' | 'unreadable';

const shownOf = (catalogs: MachineCatalogs | undefined, machine: string): Shown => {
  if (catalogs === undefined) return 'loading';
  const source = catalogs.get(machine);
  if (source === undefined) return NOTHING_PUBLISHED;
  return (source === null ? null : catalogOf(source)) ?? 'unreadable';
};

function Body(props: {
  readonly shown: Shown;
  readonly empty: (catalog: Catalog) => boolean;
  readonly none: string;
  readonly children: (catalog: Catalog) => ReactNode;
}): ReactNode {
  const { shown } = props;
  if (shown === 'loading') return <p className="rumo-settings-note">Loading…</p>;
  if (shown === 'unreadable') return <p className="rumo-settings-note">{CATALOG_UNREADABLE}</p>;
  if (props.empty(shown)) return <p className="rumo-settings-note">{props.none}</p>;
  return props.children(shown);
}

export function MachineCatalogSections(props: { readonly machine: string }): ReactNode {
  const catalogs = useMachineCatalogs();
  const failed = loadFailed(catalogs);
  const shown = useMemo(
    () => shownOf(catalogs.data, props.machine),
    [catalogs.data, props.machine],
  );
  return (
    <>
      {failed ? (
        <LoadFailed onRetry={() => catalogs.refetch()}>{CATALOG_LOAD_FAILED}</LoadFailed>
      ) : null}
      {failed && catalogs.data === undefined ? null : (
        <>
          <SettingsSection id="rumo-machine-skills" icon={TerminalWindow} title="Skills">
            <Body
              shown={shown}
              empty={(catalog) => catalog.skillGroups.length === 0}
              none={NO_SKILLS_PUBLISHED}
            >
              {(catalog) =>
                catalog.skillGroups.map((group) => {
                  const title = group.directory === null ? 'General' : `In ${group.directory}`;
                  return (
                    <div key={title} className="rumo-catalog-group">
                      <h3>{title}</h3>
                      <ul className="rumo-catalog-skills" aria-label={title}>
                        {group.skills.map((skill) => (
                          <li key={skill.name}>/{skill.name}</li>
                        ))}
                      </ul>
                    </div>
                  );
                })
              }
            </Body>
          </SettingsSection>
          <SettingsSection id="rumo-machine-lanes" icon={ListBullets} title="Lanes">
            <Body
              shown={shown}
              empty={(catalog) => catalog.lanes.length === 0}
              none={NO_LANES_PUBLISHED}
            >
              {(catalog) => (
                <ul className="rumo-chip-list" aria-label="Lanes">
                  {catalog.lanes.map((lane) => (
                    <li key={lane.name} className="rumo-chip rumo-catalog-lane">
                      {lane.default ? `${lane.name} (default)` : lane.name}
                    </li>
                  ))}
                </ul>
              )}
            </Body>
          </SettingsSection>
        </>
      )}
    </>
  );
}
