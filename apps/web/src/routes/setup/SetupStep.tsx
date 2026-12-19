import type { ReactNode } from 'react';

import { ArrowCircleRight, Circle, CheckCircle } from '../../components/icons.js';
import type { StepKey } from '../../setup/index.js';

export type StepMark = 'done' | 'next' | 'later';

const ICON = 'var(--rumo-icon-md)';

function Glyph(props: { readonly mark: StepMark }): ReactNode {
  switch (props.mark) {
    case 'done':
      return <CheckCircle size={ICON} weight="fill" aria-hidden="true" />;
    case 'next':
      return <ArrowCircleRight size={ICON} weight="bold" aria-hidden="true" />;
    case 'later':
      return <Circle size={ICON} weight="bold" aria-hidden="true" />;
  }
}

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
        <Glyph mark={mark} />
        <h3 className="rumo-setup-name">{props.name}</h3>
        {props.word === null ? null : <span className="rumo-setup-word">{props.word}</span>}
      </div>
      {children === undefined ? (
        props.summary === undefined ? null : (
          <p className="rumo-setup-summary" title={props.summaryTitle}>
            {props.summary}
          </p>
        )
      ) : (
        <div className="rumo-setup-body">{children}</div>
      )}
    </li>
  );
}
