import type { Icon, IconWeight } from '@phosphor-icons/react';

import { STATUS_LOOKS } from '../../components/badge-maps.js';
import { Sparkle } from '../../components/icons.js';
import type { ListKey } from './list-filter.js';

interface GroupWords {
  readonly chip: string;
  readonly name: string;
  readonly icon: Icon;
  readonly weight: IconWeight;
  readonly subtitle?: string;
  readonly empty: string;
}

const status = (
  key: Exclude<ListKey, 'proposals'>,
): Pick<GroupWords, 'chip' | 'name' | 'icon' | 'weight'> => {
  const { label, icon, weight } = STATUS_LOOKS[key];
  return { chip: label, name: label, icon, weight };
};

export const GROUP_WORDS: Readonly<Record<ListKey, GroupWords>> = {
  proposals: {
    chip: 'Proposals',
    name: 'Proposed by agents',
    icon: Sparkle,
    weight: 'fill',
    empty: "No proposals. An agent's follow-up tasks land here.",
  },
  backlog: {
    ...status('backlog'),
    subtitle: 'By priority, then your order',
    empty: 'No tasks.',
  },
  todo: {
    ...status('todo'),
    subtitle: 'Resumes first, then priority, then your order',
    empty: 'No tasks.',
  },
  running: {
    ...status('running'),
    empty: 'No agent is running. A task starts here when a worker takes it.',
  },
  waiting: { ...status('waiting'), empty: 'No tasks.' },
  'needs-me': {
    ...status('needs-me'),
    subtitle: 'Newest first',
    empty: 'Nothing needs you. A task lands here when its agent finishes or asks a question.',
  },
  done: { ...status('done'), empty: 'Finished tasks land here.' },
  closed: { ...status('closed'), subtitle: 'Newest first', empty: 'There are no closed tasks.' },
};
