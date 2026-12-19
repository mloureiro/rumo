import type { ReactNode } from 'react';

import { useCompactShell, usePageTitle } from '../../components/index.js';
import type { SettingsSection } from './settings-sections.js';

export function SettingsPageFrame(props: {
  readonly section: SettingsSection;
  readonly title?: string;
  readonly titleIcon?: ReactNode;
  readonly scope?: string | null;
  readonly crumb?: ReactNode;
  readonly titleEnd?: ReactNode;
  readonly action?: ReactNode;
  readonly children: ReactNode;
}): ReactNode {
  const { section, crumb, titleEnd, action, children } = props;
  const title = props.title ?? section.label;
  const compact = useCompactShell();
  const ScopeIcon = section.scopeIcon;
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
          {props.scope === null ? null : (
            <p className="rumo-settings-scope">
              <ScopeIcon size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
              <span>{props.scope ?? section.scope}</span>
            </p>
          )}
        </div>
        {action}
      </header>
      {children}
    </div>
  );
}
