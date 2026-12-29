import { useState, type ReactNode } from 'react';

import { failureSentence, useFailure } from '../../components/index.js';
import { DeleteScheduleDialog } from './DeleteScheduleDialog.js';
import type { SchedulesData } from './schedule-data.js';
import { followersOf, type ScheduleView } from './schedule-model.js';
import { ScheduleEditDialog } from './ScheduleEditDialog.js';

export interface ScheduleControls {
  readonly deleting: ScheduleView | null;
  readonly dialogs: ReactNode;
  edit(view: ScheduleView): void;
  remove(view: ScheduleView): void;
  pause(view: ScheduleView): void;
  failureOf(view: ScheduleView): string | null;
}

export function useScheduleControls(
  data: SchedulesData | null,
  onRemoved: (view: ScheduleView) => void,
): ScheduleControls {
  const [editing, setEditing] = useState<ScheduleView | null>(null);
  const [deleting, setDeleting] = useState<ScheduleView | null>(null);
  const { failure, report, clear } = useFailure<string>();
  const pause = (view: ScheduleView): void => {
    clear();
    void data
      ?.setPaused(view.wire.id, !view.wire.paused)
      .catch((error: unknown) =>
        report(
          failureSentence(
            view.wire.paused
              ? 'The schedule could not be resumed.'
              : 'The schedule could not be paused.',
            error,
          ),
          view.wire.id,
        ),
      );
  };
  return {
    deleting,
    edit: setEditing,
    remove: setDeleting,
    pause,
    failureOf: (view) => (failure?.key === view.wire.id ? failure.sentence : null),
    dialogs:
      data === null ? null : (
        <>
          <ScheduleEditDialog
            view={editing}
            listed={data.schedules ?? []}
            onClose={() => setEditing(null)}
            onSave={(view, edit) => data.update(view, edit)}
          />
          <DeleteScheduleDialog
            view={deleting}
            followed={
              deleting !== null && followersOf(deleting.wire.id, data.schedules ?? []).length > 0
            }
            onClose={() => setDeleting(null)}
            onDelete={async (view) => {
              await data.remove(view.wire.id);
              onRemoved(view);
            }}
          />
        </>
      ),
  };
}
