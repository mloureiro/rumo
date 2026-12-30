import { VisuallyHidden } from '@mantine/core';
import type { ReactNode } from 'react';

import { CheckCircle, Circle, CircleNotch } from '../../components/icons.js';
import type { Step } from '../../updates/index.js';

const MARKS = { done: CheckCircle, current: CircleNotch, pending: Circle } as const;

export function UpdateSteps({ steps }: { readonly steps: readonly Step[] }): ReactNode {
  return (
    <ol className="rumo-update-steps">
      {steps.map((step) => {
        const Glyph = MARKS[step.state];
        return (
          <li
            key={step.label.split(' ').at(-1)}
            data-state={step.state}
            aria-current={step.state === 'current' ? 'step' : undefined}
          >
            <Glyph
              size="var(--rumo-icon-md)"
              weight={step.state === 'done' ? 'fill' : 'bold'}
              aria-hidden="true"
            />
            <span>
              {step.label}
              {step.state === 'done' ? <VisuallyHidden>, done</VisuallyHidden> : null}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
