import { Fragment, type ReactNode } from 'react';

import { Robot } from '../../components/icons.js';
import { LoadFailed, loadFailed } from '../../components/index.js';
import { notOffered } from '../../servers/index.js';
import { SettingsRow, SettingsRows, Unavailable } from './settings-parts.js';
import { useSharedAgents } from './shared-agents-data.js';

export const NO_SHARED_AGENTS = 'No shared agents have been pushed yet.';
export const AGENTS_UNAVAILABLE = notOffered('shared-agents');

export function AgentsPanel(): ReactNode {
  const { page, offered, query: agents } = useSharedAgents();
  if (page !== null && !offered) return <Unavailable>{AGENTS_UNAVAILABLE}</Unavailable>;
  if (loadFailed(agents) || agents.data === 'unreadable') {
    return (
      <div className="rumo-settings-block">
        <LoadFailed onRetry={() => agents.refetch()}>
          The shared agents could not be read.{' '}
          <span className="rumo-settings-aside">
            They were sealed with another key, or the request failed. Push them again from a
            machine, or try again.
          </span>
        </LoadFailed>
      </div>
    );
  }
  return (
    <div className="rumo-settings-block">
      <div className="rumo-settings-sheet">
        <div className="rumo-settings-sheet-body">
          <p className="rumo-settings-note">
            Change one with <code>rumo agents push &lt;name&gt;</code> on any machine; remove one
            with <code>rumo agents rm --board &lt;name&gt;</code>. One push replaces the set for
            every machine.
          </p>
          {agents.data === undefined ? (
            <div className="rumo-settings-skeleton" aria-hidden="true" />
          ) : null}
          {agents.data?.length === 0 ? (
            <div className="rumo-settings-empty">
              <p>
                <strong>{NO_SHARED_AGENTS}</strong>
              </p>
              <p className="rumo-settings-note">
                Push one from a machine and every machine can run it:{' '}
                <code>rumo agents push &lt;name&gt;</code>
              </p>
            </div>
          ) : null}
        </div>
        {agents.data === undefined || agents.data.length === 0 ? null : (
          <SettingsRows label="Shared agents">
            {agents.data.map((agent) => (
              <SettingsRow key={agent.name} label={agent.name} lead={Robot} title={agent.name}>
                <p className="rumo-agent-description">
                  {agent.description ?? (
                    <span className="rumo-settings-muted">No description.</span>
                  )}
                </p>
                {agent.facts.length === 0 ? null : (
                  <dl className="rumo-settings-fact-grid">
                    {agent.facts.map((fact) => (
                      <Fragment key={fact.label}>
                        <dt>{fact.label}</dt>
                        <dd>{fact.label === 'Model' ? <code>{fact.value}</code> : fact.value}</dd>
                      </Fragment>
                    ))}
                  </dl>
                )}
              </SettingsRow>
            ))}
          </SettingsRows>
        )}
      </div>
    </div>
  );
}
