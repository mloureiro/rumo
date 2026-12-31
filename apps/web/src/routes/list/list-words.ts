import type { Icon, IconWeight } from '@phosphor-icons/react';

import { STATUS_LOOKS } from '../../components/badge-maps.js';
import { Sparkle } from '../../components/icons.js';
import { BOX_LOOKS, EMPTY_LINES } from '../board/boxes.js';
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
  key: Exclude<ListKey, 'proposals' | 'blocked'>,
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
    empty: EMPTY_LINES.proposals,
  },
  backlog: {
    ...status('backlog'),
    subtitle: 'By priority, then your order',
    empty: EMPTY_LINES.backlog,
  },
  todo: {
    ...status('todo'),
    subtitle: 'Resumes first, then priority, then your order',
    empty: EMPTY_LINES.todo,
  },
  blocked: {
    chip: BOX_LOOKS.blocked.label,
    name: BOX_LOOKS.blocked.label,
    icon: BOX_LOOKS.blocked.icon,
    weight: BOX_LOOKS.blocked.weight,
    empty: EMPTY_LINES.blocked,
  },
  running: { ...status('running'), empty: EMPTY_LINES.running },
  waiting: { ...status('waiting'), empty: EMPTY_LINES.waiting },
  'needs-me': {
    ...status('needs-me'),
    subtitle: 'Newest first',
    empty: EMPTY_LINES['needs-me'],
  },
  done: { ...status('done'), empty: EMPTY_LINES.done },
  closed: { ...status('closed'), subtitle: 'Newest first', empty: EMPTY_LINES.closed },
};
