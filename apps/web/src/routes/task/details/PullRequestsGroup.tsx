import type { ReactNode } from 'react';

import { PullRequestList } from '../Attachments.js';
import { pullRequestSummary } from '../details-model.js';
import type { TaskActions } from '../task-data.js';
import type { TaskView } from '../task-model.js';
import { DetailsGroup } from './DetailsGroup.js';

export function PullRequestsGroup(props: {
  readonly view: TaskView;
  readonly actions: TaskActions;
}): ReactNode {
  const { prs } = props.view;
  if (prs.length === 0) return null;
  return (
    <DetailsGroup name="Pull requests" note={pullRequestSummary(prs)}>
      <PullRequestList prs={prs} actions={props.actions} />
    </DetailsGroup>
  );
}
