import type { ReactNode } from 'react';

import { dayText, fullDateText, parseTime } from '../../time/format.js';
import type { UiMachine } from './machine-presence.js';
import './revoked-tag.css';

export function RevokedTag(props: { readonly machine: UiMachine }): ReactNode {
  const at = parseTime(props.machine.revokedAt);
  return at === null ? null : (
    <span className="rumo-revoked-tag" title={fullDateText(at)}>
      Revoked {dayText(at)}
    </span>
  );
}
