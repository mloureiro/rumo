import { Button } from '@mantine/core';
import { Fragment, useId, type MouseEvent, type ReactNode } from 'react';

import {
  Desktop,
  LockSimple,
  Pause,
  PencilSimple,
  Play,
  Shuffle,
  Trash,
  WifiSlash,
} from '../../components/icons.js';
import { EntityGlyph } from '../../components/IconGlyph.js';
import { awayWord, type PresentMachine } from '../../components/machines/index.js';
import type { ProjectEntry } from '../../projects/index.js';
import { isUnreadable, type ScheduleView } from './schedule-model.js';

const ICON = 'var(--rumo-icon-sm)';

export const SCHEDULE_ENDED = 'This schedule has ended';

export function ScheduleName(props: { readonly view: ScheduleView }): ReactNode {
  const { view } = props;
  return (
    <>
      {isUnreadable(view) ? (
        <LockSimple size={ICON} weight="bold" aria-hidden="true" />
      ) : (
        <EntityGlyph value={view.icon} />
      )}
      <span className="rumo-auto-name">{view.title}</span>
    </>
  );
}

export function ProjectName(props: { readonly project: ProjectEntry }): ReactNode {
  return (
    <span className="rumo-auto-project">
      <EntityGlyph value={props.project.icon} />
      <span>{props.project.label}</span>
    </span>
  );
}

export function PlaceText(props: {
  readonly machine: string | null;
  readonly info: PresentMachine | undefined;
  readonly path: string | null;
}): ReactNode {
  const { machine, info, path } = props;
  if (machine === null) {
    return (
      <span className="rumo-auto-place">
        <Shuffle size={ICON} weight="bold" aria-hidden="true" />
        <span>Any machine</span>
      </span>
    );
  }
  const offline = info?.online === false;
  return (
    <span className="rumo-auto-place">
      {offline ? (
        <WifiSlash size={ICON} weight="bold" aria-hidden="true" />
      ) : (
        <Desktop size={ICON} weight="bold" aria-hidden="true" />
      )}
      <span className="rumo-auto-place-text">
        <span className="rumo-auto-machine" data-offline={offline ? '' : undefined}>
          {offline ? `${machine} ${awayWord(info?.stopped)}` : machine}
        </span>
        {path === null ? null : (
          <>
            {' · '}
            <span className="rumo-auto-path" title={path}>
              {path.split(/(?<=\/)/).map((part, at) => (
                <Fragment key={at}>
                  {part}
                  <wbr />
                </Fragment>
              ))}
            </span>
          </>
        )}
      </span>
    </span>
  );
}

export function ScheduleActions(props: {
  readonly view: ScheduleView;
  readonly onPause: () => void;
  readonly onEdit: () => void;
  readonly onDelete: () => void;
}): ReactNode {
  const { view, onPause, onEdit, onDelete } = props;
  const { wire } = view;
  const reasonId = useId();
  const inert = wire.ended
    ? { 'aria-disabled': true, 'data-disabled': true, 'aria-describedby': reasonId }
    : {};
  const unless =
    (act: () => void) =>
    (event: MouseEvent<HTMLButtonElement>): void => {
      if (event.currentTarget.getAttribute('aria-disabled') !== 'true') act();
    };
  return (
    <div className="rumo-auto-actions">
      <div className="rumo-auto-buttons">
        <Button
          size="xs"
          variant="subtle"
          color="var(--rumo-danger)"
          leftSection={<Trash size={ICON} weight="bold" aria-hidden="true" />}
          aria-label={`Delete ${view.title}`}
          data-delete={wire.id}
          onClick={onDelete}
        >
          Delete
        </Button>
        <Button
          size="xs"
          variant="default"
          {...inert}
          leftSection={<PencilSimple size={ICON} weight="bold" aria-hidden="true" />}
          aria-label={`Edit ${view.title}`}
          onClick={unless(onEdit)}
        >
          Edit
        </Button>
        <Button
          size="xs"
          variant="default"
          {...inert}
          leftSection={
            wire.paused ? (
              <Play size={ICON} weight="bold" aria-hidden="true" />
            ) : (
              <Pause size={ICON} weight="bold" aria-hidden="true" />
            )
          }
          aria-label={`${wire.paused ? 'Resume' : 'Pause'} ${view.title}`}
          onClick={unless(onPause)}
        >
          {wire.paused ? 'Resume' : 'Pause'}
        </Button>
      </div>
      {wire.ended ? (
        <span id={reasonId} className="rumo-auto-reason">
          {SCHEDULE_ENDED}
        </span>
      ) : null}
    </div>
  );
}
