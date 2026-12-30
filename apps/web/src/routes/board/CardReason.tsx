import { Tooltip, VisuallyHidden } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { useId, useRef, useState, type ReactNode } from 'react';

import {
  Clock,
  Hourglass,
  LockSimple,
  Pause,
  Prohibit,
  Question,
  Warning,
  WifiSlash,
} from '../../components/icons.js';
import type { CardReason, ReasonIcon } from './card-reason.js';
import { useSyncedPulse } from './live-pulse.js';
import { COARSE_QUERY } from './slice-open.js';

const ICONS = {
  question: Question,
  locked: LockSimple,
  failure: Warning,
  blocked: Prohibit,
  pause: Pause,
  'usage-hold': Hourglass,
  slot: Hourglass,
  clock: Clock,
  offline: WifiSlash,
  stopped: WifiSlash,
} as const;

function ReasonGlyph(props: { readonly icon: ReasonIcon }): ReactNode {
  const { icon } = props;
  if (icon === 'dot') return <span className="rumo-card-dot" aria-hidden="true" />;
  const Glyph = ICONS[icon];
  return (
    <Glyph
      size="var(--rumo-icon-sm)"
      weight="bold"
      {...(icon === 'offline' || icon === 'stopped'
        ? { role: 'img', 'aria-label': icon }
        : { 'aria-hidden': true })}
    />
  );
}

export interface CardReasonLineProps {
  readonly reason: CardReason;
  readonly twoLines: boolean;
  readonly offlineNote: string | null;
  readonly pulsing: boolean;
}

export function CardReasonLine(props: CardReasonLineProps): ReactNode {
  const { reason, twoLines, offlineNote, pulsing } = props;
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  const coarse = useMediaQuery(COARSE_QUERY, false, { getInitialValueInEffect: false });
  const [tapped, setTapped] = useState(false);
  useSyncedPulse(ref, pulsing);
  const tip =
    offlineNote === null || offlineNote === reason.title
      ? offlineNote
      : `${reason.title}. ${offlineNote}`;
  const line = (
    <div
      ref={ref}
      className="rumo-card-why"
      data-tone={reason.tone}
      data-reason={reason.kind}
      data-lines={twoLines ? '2' : undefined}
      data-pulse={pulsing ? 'true' : undefined}
      {...(tip === null
        ? { title: reason.title }
        : {
            'data-offline': 'true',
            tabIndex: 0,
            'aria-describedby': id,
            onClick: () => setTapped((open) => !open),
            onBlur: () => setTapped(false),
          })}
    >
      {reason.icon === null ? null : <ReasonGlyph icon={reason.icon} />}
      <span className="rumo-card-why-text">{reason.text}</span>
      {reason.more === undefined ? null : (
        <span className="rumo-card-why-more">+{reason.more}</span>
      )}
    </div>
  );
  if (tip === null) return line;
  return (
    <>
      <Tooltip
        label={tip}
        multiline
        w={230}
        withArrow
        position="bottom-start"
        color="var(--rumo-text-strong)"
        events={{ hover: true, focus: true, touch: true }}
        {...(coarse ? { opened: tapped } : {})}
        styles={{
          tooltip: {
            color: 'var(--rumo-surface-raised)',
            fontSize: 'var(--rumo-text-caption)',
            fontWeight: 500,
            lineHeight: 1.4,
            boxShadow: 'var(--rumo-shadow-float)',
          },
        }}
      >
        {line}
      </Tooltip>
      <VisuallyHidden id={id}>{tip}</VisuallyHidden>
    </>
  );
}
