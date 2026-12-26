import type { ReactNode } from 'react';

import type { MovePlan } from './drag-plan.js';
import { hintOf } from './move-steps.js';
import './moving.css';

export function KeyboardHint(props: { readonly plan: MovePlan }): ReactNode {
  return <div className="rumo-key-hint">{hintOf(props.plan)}</div>;
}
