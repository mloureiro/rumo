import { Title } from '@mantine/core';
import type { ReactNode } from 'react';
import { Link } from 'react-router';

import { LoadFailed, StatusBadge, usePageTitle } from '../../components/index.js';
import { iconLabel } from '../../components/icon-label.js';
import { Smiley } from '../../components/icons.js';
import { IconGlyph } from '../../components/IconGlyph.js';
import { usePhone } from '../../components/layout-tier.js';
import { useProjectFilter } from '../../projects/project-filter.js';
import { useProjects } from '../../projects/use-projects.js';
import { useClosedCards } from '../../tasks/closed-cards.js';
import { useNow } from '../../time/clock.js';
import { agoText, parseTime } from '../../time/format.js';
import './closed.css';

export const NO_CLOSED = 'There are no closed tasks.';

export function ClosedPage(): ReactNode {
  usePageTitle('Closed');

  const { projectId } = useProjectFilter();
  const now = useNow();
  const phone = usePhone();
  const entries = useProjects()?.projects;
  const closed = useClosedCards(true);
  const cards = closed.cards ?? [];
  const labels = projectId === null && entries !== undefined && entries.length > 1 ? entries : null;
  return (
    <div className="rumo-closed">
      <Title order={1} className="rumo-closed-heading">
        Closed
      </Title>
      {closed.failed ? (
        <LoadFailed onRetry={closed.retry}>The closed tasks could not be loaded.</LoadFailed>
      ) : null}
      {closed.cards !== undefined && cards.length === 0 ? (
        <p className="rumo-closed-note">{NO_CLOSED}</p>
      ) : null}
      {cards.length === 0 ? null : (
        <ul className="rumo-closed-list" aria-label="Closed tasks">
          {cards.map((card) => {
            const at = parseTime(card.task.updatedAt);
            const project = labels?.find((entry) => entry.id === card.task.projectId)?.label;
            return (
              <li
                key={card.task.id}
                className="rumo-closed-row"
                data-phone={phone ? 'true' : undefined}
              >
                <div className="rumo-closed-title">
                  {card.icon === null ? null : (
                    <span
                      className="rumo-closed-emoji"
                      role="img"
                      aria-label={iconLabel(card.icon)}
                    >
                      <IconGlyph
                        value={card.icon}
                        fallback={<Smiley size="1em" weight="bold" aria-hidden="true" />}
                      />
                    </span>
                  )}
                  <Link to={`/tasks/${card.task.id}`}>{card.title}</Link>
                </div>
                <div className="rumo-closed-meta">
                  {project === undefined ? null : (
                    <span className="rumo-closed-where">{project}</span>
                  )}
                  <span className="rumo-closed-status">
                    <StatusBadge status={card.task.status} />
                  </span>
                  {at === null ? null : <span className="rumo-closed-age">{agoText(at, now)}</span>}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
