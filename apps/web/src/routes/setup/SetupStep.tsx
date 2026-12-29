import type { ReactNode } from 'react';

import { Check } from '../../components/icons.js';
import { STEP_ORDER, type StepKey } from '../../setup/index.js';

export type StepMark = 'done' | 'next' | 'later';

export function SetupStep(props: {
  readonly stepKey: StepKey;
  readonly name: string;
  readonly mark: StepMark;
  readonly word: string | null;
  readonly summary?: ReactNode;
  readonly summaryTitle?: string;
  readonly children?: ReactNode;
}): ReactNode {
  const { mark, children } = props;
  return (
    <li
      className="rumo-setup-step"
      data-step={props.stepKey}
      data-mark={mark}
      aria-current={mark === 'next' ? 'step' : undefined}
    >
      <div className="rumo-setup-row">
        <span className="rumo-setup-number" aria-hidden="true">
          {mark === 'done' ? (
            <Check size="var(--rumo-icon-md)" weight="bold" />
          ) : (
            STEP_ORDER.indexOf(props.stepKey) + 1
          )}
        </span>
        <h3 className="rumo-setup-name">{props.name}</h3>
        {props.word === null ? (
          <span className="rumo-setup-word" aria-hidden="true">
            —
          </span>
        ) : (
          <span className="rumo-setup-word">{props.word}</span>
        )}
      </div>
      {props.summary === undefined ? null : (
        <p className="rumo-setup-summary" title={props.summaryTitle}>
          {props.summary}
        </p>
      )}
      {children === undefined ? null : <div className="rumo-setup-body">{children}</div>}
    </li>
  );
}
