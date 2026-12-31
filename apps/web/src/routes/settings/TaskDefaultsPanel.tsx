import { useId, type ReactNode } from 'react';
import { Link } from 'react-router';

import { LoadFailed, LoadingShape } from '../../components/index.js';
import { projectPageHref, useProjects, type ProjectEntry } from '../../projects/index.js';
import {
  CLAUDE_DEFAULT,
  RUN_DEFAULTS_FEATURE,
  projectRunDefaults,
  runDefaultOptions,
  runDefaultsText,
  useRunDefaults,
  type RunDefaultField,
  type RunDefaultsAnswer,
} from '../../run-defaults/index.js';
import { notOffered } from '../../servers/index.js';
import { DefaultRows, type DefaultRow } from './default-rows.js';
import { ArchivedTag, StaticGlyph } from './ProjectRows.js';
import { SettingsRows, SettingsSection, Unavailable } from './settings-parts.js';

const DEFAULTS_HELP =
  'What a new task or schedule gets when its model or effort is left at Default. Tasks and schedules that already exist keep what they have.';
export const DEFAULTS_NOT_LOADED = 'The task defaults could not be loaded.';
const UNSET_META = 'Claude Code decides when none is set.';

const FIELDS: readonly { field: RunDefaultField; title: string; meta: string }[] = [
  { field: 'model', title: 'Model', meta: 'Passed to Claude Code as the model of each run.' },
  { field: 'effort', title: 'Effort', meta: 'Passed to Claude Code as the effort of each run.' },
];

const accountRows = (defaults: RunDefaultsAnswer): readonly DefaultRow[] =>
  FIELDS.map(({ field, title, meta }) => {
    const stored = defaults.account[field];
    return {
      field,
      title,
      stored,
      options: runDefaultOptions(field, CLAUDE_DEFAULT, stored),
      meta: stored === null ? UNSET_META : meta,
    };
  });

function OwnDefaults(props: {
  readonly defaults: RunDefaultsAnswer;
  readonly projects: readonly ProjectEntry[];
}): ReactNode {
  const heading = useId();
  const rows = props.projects.flatMap((project) => {
    const text = runDefaultsText(projectRunDefaults(props.defaults, project.id));
    return text === null ? [] : [{ project, text }];
  });
  if (rows.length === 0) return null;
  return (
    <SettingsSection id={heading} title="Projects with their own">
      <SettingsRows label="Projects with their own">
        {rows.map(({ project, text }) => (
          <li key={project.id} className="rumo-settings-row-item">
            <StaticGlyph icon={project.icon} />
            <div className="rumo-settings-row-body">
              <div className="rumo-settings-row-head">
                <Link className="rumo-settings-row-title" to={projectPageHref(project.id)}>
                  {project.label}
                </Link>
                {project.archived ? <ArchivedTag archivedAt={project.archivedAt} /> : null}
              </div>
            </div>
            <span className="rumo-default-text">{text}</span>
          </li>
        ))}
      </SettingsRows>
    </SettingsSection>
  );
}

export function TaskDefaultsPanel(): ReactNode {
  const data = useRunDefaults();
  const projects = useProjects();
  const heading = useId();
  if (data === null) return null;
  if (!data.offered) return <Unavailable>{notOffered(RUN_DEFAULTS_FEATURE)}</Unavailable>;
  const { defaults } = data;
  if (defaults === undefined) {
    return data.failed ? (
      <LoadFailed onRetry={data.retry}>{DEFAULTS_NOT_LOADED}</LoadFailed>
    ) : (
      <LoadingShape shape="card" />
    );
  }
  return (
    <>
      <SettingsSection
        id={heading}
        title="New tasks and schedules"
        scope="account"
        help={DEFAULTS_HELP}
      >
        <DefaultRows label="New tasks and schedules" data={data} rows={accountRows(defaults)} />
      </SettingsSection>
      <OwnDefaults defaults={defaults} projects={projects?.projects ?? []} />
    </>
  );
}
