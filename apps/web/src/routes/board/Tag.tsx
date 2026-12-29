import type { Icon, IconWeight } from '@phosphor-icons/react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';

import {
  Eye,
  Hourglass,
  Pause,
  Prohibit,
  Question,
  Robot,
  Sparkle,
} from '../../components/icons.js';
import type { TagKind, TagSpec } from './badges.js';
import './card.css';

const ICONS: Readonly<Partial<Record<TagKind, { icon: Icon; weight: IconWeight }>>> = {
  question: { icon: Question, weight: 'bold' },
  waits: { icon: Prohibit, weight: 'bold' },
  'usage-hold': { icon: Hourglass, weight: 'bold' },
  slot: { icon: Hourglass, weight: 'bold' },
  proposed: { icon: Sparkle, weight: 'fill' },
  'started-by-agent': { icon: Robot, weight: 'bold' },
  watches: { icon: Eye, weight: 'bold' },
  pause: { icon: Pause, weight: 'bold' },
};

export function Tag(props: { readonly tag: TagSpec }): ReactNode {
  const { tag } = props;
  if (tag.kind === 'proposals') {
    return (
      <Link
        to="/list?status=proposals"
        className="rumo-tag"
        data-kind={tag.kind}
        title={tag.label}
        aria-label={`${tag.label}, open them in List`}
        draggable={false}
      >
        <Sparkle size="var(--rumo-icon-sm)" weight="fill" aria-hidden="true" />
        <span className="rumo-tag-text">{tag.label}</span>
      </Link>
    );
  }
  const mark = ICONS[tag.kind];
  return (
    <span className="rumo-tag" data-kind={tag.kind} title={tag.title ?? tag.label}>
      {mark === undefined ? null : (
        <mark.icon size="var(--rumo-icon-sm)" weight={mark.weight} aria-hidden="true" />
      )}
      <span className="rumo-tag-text">{tag.label}</span>
      {tag.more === undefined ? null : <span className="rumo-tag-more">+{tag.more}</span>}
    </span>
  );
}
