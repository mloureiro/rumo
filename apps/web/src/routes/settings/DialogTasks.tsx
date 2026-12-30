import type { ReactNode } from 'react';
import { Link } from 'react-router';

import { IconGlyph } from '../../components/IconGlyph.js';
import type { BoardCard } from '../../tasks/card-model.js';
import './dialog-tasks.css';

export function DialogTasks(props: {
  readonly tasks: readonly BoardCard[];
  readonly linked?: boolean;
}): ReactNode {
  return (
    <ul className="rumo-dialog-tasks">
      {props.tasks.map(({ task, title, icon }) => (
        <li key={task.id}>
          {icon === null ? null : (
            <span aria-hidden="true">
              <IconGlyph value={icon} fallback={null} />{' '}
            </span>
          )}
          {props.linked === true ? <Link to={`/tasks/${task.id}`}>{title}</Link> : title}
          {props.linked === true && task.machine !== null ? ` · Running on ${task.machine}` : null}
        </li>
      ))}
    </ul>
  );
}
