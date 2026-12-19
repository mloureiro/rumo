import { listClientTasksRoute } from '@rumo/contract';
import { Title } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { useMemo, type ReactNode } from 'react';
import { Link } from 'react-router';

import { LoadFailed, loadFailed, StatusBadge, usePageTitle } from '../../components/index.js';
import { iconLabel } from '../../components/icon-label.js';
import { Smiley } from '../../components/icons.js';
import { IconGlyph } from '../../components/IconGlyph.js';
import { usePhone } from '../../components/layout-tier.js';
import { useEpicFilter } from '../../epics/epic-filter.js';
import { usePage } from '../../pages/index.js';
import { useProjectFilter } from '../../projects/project-filter.js';
import { useProjects } from '../../projects/use-projects.js';
import { useNow } from '../../time/clock.js';
import { EPICS_FEATURE, leanList, withEpic } from '../../tasks/task-list.js';
import { decryptCard, type BoardCard } from '../../tasks/card-model.js';
import { agoText, parseTime } from '../../time/format.js';
import './closed.css';

export const NO_CLOSED = 'There are no closed tasks.';
export const CLOSED_POLL_MS = 15_000;

const newestFirst = (left: BoardCard, right: BoardCard): number =>
  (parseTime(right.task.updatedAt) ?? 0) - (parseTime(left.task.updatedAt) ?? 0);

export function ClosedPage(): ReactNode {
  usePageTitle('Closed');

  const page = usePage();
  const { projectId } = useProjectFilter();
  const { epicId } = useEpicFilter();
  const now = useNow();
  const phone = usePhone();
  const entries = useProjects()?.projects;
  const closed = useQuery({
    queryKey: [...(page?.base ?? []), 'closed', projectId ?? 'all'],
    enabled: page !== null,
    refetchInterval: CLOSED_POLL_MS,
    queryFn: async (): Promise<BoardCard[]> => {
      if (page === null) return [];
      const answer = await page.call(listClientTasksRoute, {
        ...leanList(page.features),
        ...withEpic(page.features),
        closed: 'true',
        ...(projectId === null || !page.features.includes('projects')
          ? {}
          : { project: projectId }),
      });
      const cards = await Promise.all(
        answer.tasks.filter((task) => task.closed).map((task) => decryptCard(page.keys, task)),
      );
      return cards.sort(newestFirst);
    },
  });
  const filtering = epicId !== null && page?.features.includes(EPICS_FEATURE) === true;
  const cards = useMemo(
    () =>
      filtering
        ? (closed.data ?? []).filter((card) => card.task.epicId === epicId)
        : (closed.data ?? []),
    [closed.data, epicId, filtering],
  );
  const labels = projectId === null && entries !== undefined && entries.length > 1 ? entries : null;
  return (
    <div className="rumo-closed">
      <Title order={1} className="rumo-closed-heading">
        Closed
      </Title>
      {loadFailed(closed) ? (
        <LoadFailed onRetry={() => closed.refetch()}>
          The closed tasks could not be loaded.
        </LoadFailed>
      ) : null}
      {closed.data !== undefined && cards.length === 0 ? (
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
