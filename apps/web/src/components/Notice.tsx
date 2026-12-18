import type { Icon } from '@phosphor-icons/react';
import type { ReactNode } from 'react';

import { CheckCircle, Info, WarningCircle } from './icons.js';
import './notice.css';

export type NoticeTone = 'danger' | 'ok' | 'warn' | 'info';

const NOTICE_ICON: Readonly<Record<NoticeTone, Icon>> = {
  danger: WarningCircle,
  warn: WarningCircle,
  ok: CheckCircle,
  info: Info,
};

export function Notice(props: {
  readonly tone: NoticeTone;
  readonly children: ReactNode;
  readonly action?: ReactNode;
}): ReactNode {
  const Glyph = NOTICE_ICON[props.tone];
  return (
    <div
      className="rumo-notice"
      data-tone={props.tone}
      role={props.tone === 'danger' ? 'alert' : 'status'}
    >
      <Glyph size="var(--rumo-icon-md)" weight="fill" aria-hidden="true" />
      <div className="rumo-notice-text">{props.children}</div>
      {props.action}
    </div>
  );
}
