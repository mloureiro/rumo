import type { ReactNode } from 'react';

import { useCompactShell, usePageTitle } from '../../components/index.js';
import { SCOPE_TAGS, type SettingsSection } from './settings-sections.js';

export function SettingsPageFrame(props: {
  readonly section: SettingsSection;
  readonly title?: string;
  readonly titleIcon?: ReactNode;
  readonly lead?: string | null;
  readonly crumb?: ReactNode;
  readonly titleEnd?: ReactNode;
  readonly action?: ReactNode;
  readonly children: ReactNode;
}): ReactNode {
  const { section, crumb, titleEnd, action, children } = props;
  const title = props.title ?? section.label;
  const compact = useCompactShell();
  const lead = props.lead === undefined ? section.lead : props.lead;
  const tag = props.lead === undefined && section.scope !== null ? SCOPE_TAGS[section.scope] : null;
  usePageTitle(title);
  return (
    <div className="rumo-settings-page">
      <header className="rumo-settings-head">
        <div className="rumo-settings-head-text">
          {compact ? null : crumb}
          {compact && titleEnd === undefined ? null : (
            <div className="rumo-settings-title-row">
              {compact ? null : (
                <h1 className="rumo-settings-title">
                  {props.titleIcon}
                  {props.titleIcon === undefined ? null : ' '}
                  {title}
                </h1>
              )}
              {titleEnd}
            </div>
          )}
          {tag === null ? null : (
            <p className="rumo-settings-scope">
              <tag.icon size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
              <span>{tag.text}</span>
            </p>
          )}
          {lead === null ? null : <p className="rumo-settings-page-lead">{lead}</p>}
        </div>
        {action}
      </header>
      {children}
    </div>
  );
}
