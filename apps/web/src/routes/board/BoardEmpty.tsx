import { Button } from '@mantine/core';
import type { TaskStatus } from '@rumo/contract';
import type { ReactNode } from 'react';

import { STATUS_LOOKS } from '../../components/badge-maps.js';
import { ArrowRight, FunnelSimpleX, Plugs, Plus } from '../../components/icons.js';
import { useNewTask, usePhone } from '../../components/index.js';
import { useEpicFilter } from '../../epics/epic-filter.js';
import { useProjectFilter } from '../../projects/project-filter.js';
import './board.css';

const FLOW: readonly TaskStatus[] = ['todo', 'running', 'needs-me', 'done'];

function Flow(): ReactNode {
  return (
    <ol className="rumo-board-flow" aria-label="How a task moves">
      {FLOW.map((status, index) => {
        const look = STATUS_LOOKS[status];
        const Glyph = look.icon;
        return (
          <li key={status} data-step={status}>
            {index === 0 ? null : (
              <ArrowRight
                className="rumo-board-flow-arrow"
                size="var(--rumo-icon-sm)"
                weight="bold"
                aria-hidden="true"
              />
            )}
            <Glyph
              className="rumo-board-flow-step"
              size="var(--rumo-icon-md)"
              weight={look.weight}
              aria-hidden="true"
            />
            {look.label}
          </li>
        );
      })}
    </ol>
  );
}

export function BoardEmpty(props: { readonly workerless: boolean }): ReactNode {
  const { enabled, open } = useNewTask();
  const phone = usePhone();
  return (
    <div className="rumo-board-empty">
      <h2>No tasks yet</h2>
      <p>
        Write a prompt and a worker runs it with Claude Code. The task comes back to Needs me when
        the agent finishes or has a question.
      </p>
      {enabled ? (
        <div className="rumo-board-empty-actions">
          <Button
            variant="default"
            leftSection={<Plus size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
            onClick={() => open()}
          >
            New task
          </Button>
          {phone ? null : (
            <span className="rumo-board-empty-hint">
              or press <kbd>C</kbd>
            </span>
          )}
        </div>
      ) : null}
      {phone ? null : <Flow />}
      {props.workerless ? (
        <div className="rumo-board-notice" role="status">
          <Plugs size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
          <div>
            <strong>No worker is connected.</strong> Tasks wait in Todo until one is.{' '}
            {phone
              ? 'On the Mac that runs the server, choose Connect worker… in the menu-bar menu.'
              : 'On the Mac that runs the server, open the menu-bar menu and choose Connect worker…'}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function BoardEpicEmpty(): ReactNode {
  const { choose } = useEpicFilter();
  return (
    <div className="rumo-board-empty">
      <h2>No open tasks in this epic</h2>
      <p>Other tasks of this project are still on the board.</p>
      <div className="rumo-board-empty-actions">
        <Button
          variant="default"
          leftSection={
            <FunnelSimpleX size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
          }
          onClick={() => choose(null)}
        >
          Show all epics
        </Button>
      </div>
    </div>
  );
}

export function BoardFilteredEmpty(props: {
  readonly projectName: string | null;
  readonly hidden: number;
}): ReactNode {
  const { choose } = useProjectFilter();
  const { projectName, hidden } = props;
  return (
    <div className="rumo-board-empty">
      <h2>{projectName === null ? 'No open tasks here' : `No open tasks in ${projectName}`}</h2>
      <p>
        {hidden === 1
          ? '1 open task is in another project.'
          : `${hidden} open tasks are in other projects.`}
      </p>
      <div className="rumo-board-empty-actions">
        <Button
          variant="default"
          leftSection={
            <FunnelSimpleX size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
          }
          onClick={() => choose(null)}
        >
          Show all projects
        </Button>
      </div>
    </div>
  );
}
