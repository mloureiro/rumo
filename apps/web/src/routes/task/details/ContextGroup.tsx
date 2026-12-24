import type { ReactNode } from 'react';

import type { ContextUsage } from '../../../tasks/context-model.js';
import { ContextBar } from '../ContextBar.js';
import { DetailsGroup } from './DetailsGroup.js';

export function ContextGroup(props: { readonly usage: ContextUsage | null }): ReactNode {
  if (props.usage === null) return null;
  return (
    <DetailsGroup name="Context">
      <ContextBar usage={props.usage} />
    </DetailsGroup>
  );
}
