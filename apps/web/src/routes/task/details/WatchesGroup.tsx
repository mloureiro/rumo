import type { ReactNode } from 'react';

import { WatchList } from '../Attachments.js';
import type { TaskActions } from '../task-data.js';
import type { TaskView } from '../task-model.js';
import { DetailsGroup } from './DetailsGroup.js';

export function WatchesGroup(props: {
  readonly view: TaskView;
  readonly actions: TaskActions;
}): ReactNode {
  const { watches } = props.view;
  if (watches.length === 0) return null;
  return (
    <DetailsGroup name="Watches">
      <WatchList watches={watches} actions={props.actions} />
    </DetailsGroup>
  );
}
