import type { ReactNode } from 'react';

import { Clock } from '../../components/icons.js';
import { inText } from '../../time/format.js';

export function UsageHoldTag(props: { readonly until: number; readonly now: number }): ReactNode {
  return (
    <span className="rumo-settings-tag" data-tone="warning">
      <Clock size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
      Usage hold, ends {inText(props.until, props.now)}
    </span>
  );
}
