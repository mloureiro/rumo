import { Button } from '@mantine/core';
import type { TaskStatus } from '@rumo/contract';
import type { ReactNode } from 'react';

import { STATUS_LOOKS } from '../../components/badge-maps.js';
import { ArrowRight, Plus } from '../../components/icons.js';
import { useNewTask, usePhone } from '../../components/index.js';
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

export function BoardEmpty(): ReactNode {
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
    </div>
  );
}
