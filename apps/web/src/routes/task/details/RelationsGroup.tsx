import { MAX_TASK_DEPENDENCIES } from '@rumo/contract';
import { useId, useRef, type ReactNode } from 'react';

import { X } from '../../../components/icons.js';
import { LIMIT_REASON, SaveMark, TaskPicker, type SaveMarks } from '../../../components/index.js';
import { DEPENDENCIES_FEATURE } from '../../../tasks/task-list.js';
import { FollowUps } from '../FollowUps.js';
import type { TaskActions, TaskData } from '../task-data.js';
import type { TaskView } from '../task-model.js';
import { DetailsGroup } from './DetailsGroup.js';
import { ForkOfItem } from './ForkOfItem.js';
import { RelatedItem } from './RelatedItem.js';

function Relation(props: { readonly name: string; readonly children: ReactNode }): ReactNode {
  return (
    <section className="rumo-details-relation" aria-label={props.name.replace(/ · .*$/, '')}>
      <h3 className="rumo-details-sub">{props.name}</h3>
      {props.children}
    </section>
  );
}

export function RelationsGroup(props: {
  readonly view: TaskView;
  readonly data: TaskData;
  readonly actions: TaskActions;
  readonly marks: SaveMarks;
  readonly projectName: string | null;
}): ReactNode {
  const { view, data, actions, marks, projectName } = props;
  const { task, dependencies, parent, followUps } = view;
  const reasonId = useId();
  const picker = useRef<HTMLDivElement>(null);
  const waitsOffered = data.features.includes(DEPENDENCIES_FEATURE);
  const forkOf = task.forkOf ?? null;
  if (!waitsOffered && forkOf === null && parent === null && followUps.length === 0) return null;

  const busy = marks.saving === 'waits';
  const waitIds = dependencies.map(({ id }) => id);
  const full = waitIds.length >= MAX_TASK_DEPENDENCIES;
  const changeWaits = (ids: readonly string[], refusal: string | null): void => {
    void marks.apply('waits', async () => {
      const outcome = await actions.setWaitsFor(ids);
      if (outcome === 'refused' && refusal !== null) return { failed: refusal };
      return outcome === 'saved';
    });
  };
  const stopWaiting = (id: string): void => {
    if (busy) return;
    picker.current?.querySelector('button')?.focus();
    changeWaits(
      waitIds.filter((entry) => entry !== id),
      null,
    );
  };

  return (
    <DetailsGroup name="Relations">
      {!waitsOffered || dependencies.length === 0 ? null : (
        <Relation name="Waits for">
          <ul className="rumo-details-items">
            {dependencies.map(({ id, title, icon, status, state }) => (
              <li key={id}>
                <RelatedItem id={id} title={title} icon={icon} status={status} state={state}>
                  <button
                    type="button"
                    className="rumo-details-remove"
                    aria-label={`Stop waiting for ${title}`}
                    title="Stop waiting for it"
                    aria-disabled={busy ? true : undefined}
                    onClick={() => stopWaiting(id)}
                  >
                    <X size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
                  </button>
                </RelatedItem>
              </li>
            ))}
          </ul>
        </Relation>
      )}
      {forkOf === null ? null : (
        <Relation name="Fork of">
          <ForkOfItem data={data} id={forkOf} />
        </Relation>
      )}
      {parent === null ? null : (
        <Relation name="Parent">
          <RelatedItem
            id={parent.id}
            title={parent.title}
            icon={parent.icon}
            status={parent.closed ? 'closed' : parent.status}
            state={parent.state}
          />
        </Relation>
      )}
      {followUps.length === 0 ? null : (
        <Relation name={`Follow-ups · ${followUps.length}`}>
          <FollowUps view={view} data={data} actions={actions} />
        </Relation>
      )}
      {!waitsOffered ? null : (
        <div className="rumo-details-waits" ref={picker}>
          <TaskPicker
            label="Waits for…"
            scope={{
              taskId: task.id,
              projectId: task.projectId,
              projectLabel: projectName ?? 'this project',
              epicId: view.epicId,
              epicLabel: data.epics?.find((epic) => epic.id === view.epicId)?.label ?? null,
              picked: waitIds,
            }}
            busy={busy}
            disabledReason={full ? LIMIT_REASON : null}
            reasonId={reasonId}
            onPick={(id, title) =>
              changeWaits([...waitIds, id], `${title} already waits for this task.`)
            }
          />
          <SaveMark marks={marks} name="waits" />
          {full ? (
            <p id={reasonId} className="rumo-task-note">
              {LIMIT_REASON}
            </p>
          ) : null}
        </div>
      )}
    </DetailsGroup>
  );
}
