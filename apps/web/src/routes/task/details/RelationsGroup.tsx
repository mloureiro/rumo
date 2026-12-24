import { Anchor } from '@mantine/core';
import type { ReactNode } from 'react';
import { Link } from 'react-router';

import { STATUS_LOOKS } from '../../../components/badge-maps.js';
import { StatusBadge, WaitsForControl, type SaveMarks } from '../../../components/index.js';
import type { EpicEntry } from '../../../epics/index.js';
import { DEPENDENCIES_FEATURE } from '../../../tasks/task-list.js';
import { DetailRow } from '../DetailRow.js';
import { FollowUps } from '../FollowUps.js';
import type { TaskActions, TaskData } from '../task-data.js';
import type { Dependency, TaskView } from '../task-model.js';
import { DetailsGroup } from './DetailsGroup.js';
import { ForkOfRow } from './ForkOfRow.js';

function statusMark(status: Dependency['status']): ReactNode {
  const look = STATUS_LOOKS[status];
  const Glyph = look.icon;
  return (
    <span role="img" aria-label={look.label} title={look.label}>
      <Glyph size="var(--rumo-icon-sm)" weight={look.weight ?? 'bold'} aria-hidden="true" />
    </span>
  );
}

export function RelationsGroup(props: {
  readonly view: TaskView;
  readonly data: TaskData;
  readonly actions: TaskActions;
  readonly marks: SaveMarks;
  readonly phone: boolean;
  readonly projectName: string | null;
}): ReactNode {
  const { view, data, actions, marks, phone, projectName } = props;
  const { task } = view;
  const waitsOffered = data.features.includes(DEPENDENCIES_FEATURE);
  const forkOf = task.forkOf ?? null;
  const followUpCount = view.followUps.length;
  if (!waitsOffered && forkOf === null && view.parent === null && followUpCount === 0) return null;

  const changeWaits = (ids: readonly string[], refusal: string | null): void => {
    void marks.apply('waits', async () => {
      const outcome = await actions.setWaitsFor(ids);
      if (outcome === 'refused' && refusal !== null) return { failed: refusal };
      return outcome === 'saved';
    });
  };
  const waitsFor = view.dependencies.map(({ id, title, status }) => ({
    id,
    title,
    mark: statusMark(status),
  }));
  const epics: readonly EpicEntry[] = data.epics ?? [];

  return (
    <DetailsGroup name="Relations">
      {!waitsOffered && forkOf === null && view.parent === null ? null : (
        <div className="rumo-task-rows" data-phone={phone ? '' : undefined}>
          {!waitsOffered ? null : (
            <DetailRow label="Waits for" marks={marks} name="waits">
              <WaitsForControl
                chips={waitsFor}
                busy={marks.saving === 'waits'}
                scope={{
                  taskId: task.id,
                  projectId: task.projectId,
                  projectLabel: projectName ?? 'this project',
                  epicId: view.epicId,
                  epicLabel: epics.find((epic) => epic.id === view.epicId)?.label ?? null,
                }}
                onAdd={(id, title) =>
                  changeWaits(
                    [...waitsFor.map((entry) => entry.id), id],
                    `${title} already waits for this task.`,
                  )
                }
                onRemove={(id) =>
                  changeWaits(
                    waitsFor.map((entry) => entry.id).filter((entry) => entry !== id),
                    null,
                  )
                }
              />
            </DetailRow>
          )}
          {forkOf === null ? null : <ForkOfRow data={data} id={forkOf} marks={marks} />}
          {view.parent === null ? null : (
            <DetailRow label="Follow-up of" marks={marks} name="parent">
              <Anchor inherit component={Link} to={`/tasks/${view.parent.id}`}>
                {view.parent.title}
              </Anchor>
              <StatusBadge status={view.parent.closed ? 'closed' : view.parent.status} />
            </DetailRow>
          )}
        </div>
      )}
      {followUpCount === 0 ? null : (
        <section className="rumo-details-follow-ups" aria-label="Follow-ups">
          <h3 className="rumo-task-note">Follow-ups · {followUpCount}</h3>
          <FollowUps view={view} data={data} actions={actions} />
        </section>
      )}
    </DetailsGroup>
  );
}
