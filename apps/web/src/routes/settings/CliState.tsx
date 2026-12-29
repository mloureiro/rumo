import type { MachineState } from '@rumo/contract';
import type { ReactNode } from 'react';

import { CLI_LOOKS } from '../../components/machines/index.js';

export function CliState(props: {
  readonly status: MachineState;
  readonly version?: string | null;
}): ReactNode {
  const { status, version = null } = props;
  const { icon: Glyph, weight, label } = CLI_LOOKS[status];
  return (
    <span className="rumo-cli-state" data-status={status}>
      <Glyph size="var(--rumo-icon-sm)" weight={weight} aria-hidden="true" />
      {version === null ? label : `${label} · ${version}`}
    </span>
  );
}
