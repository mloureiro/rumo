import type { UiUpdateState } from '@rumo/contract';
import type { ReactNode, RefObject } from 'react';

import { Notice } from '../../components/index.js';
import { useNow } from '../../time/clock.js';
import {
  firstCard,
  resultSummary,
  resultTitle,
  sentence,
  stopsAll,
  fullSentence,
  goBackLabel,
  goBackTarget,
  isWeb,
  whenText,
  type TitleOf,
} from '../../updates/index.js';
import { GoBack } from './GoBack.js';
import { UpdateTaskRows, verdictRows } from './UpdateTaskRows.js';

export const BY_HAND_TEXT = 'The manual says how to go back by hand.';

export function LastUpdateCard(props: {
  readonly state: UiUpdateState;
  readonly titleOf: TitleOf;
  readonly busy: boolean;
  readonly headingRef: RefObject<HTMLHeadingElement | null>;
  readonly onBack: () => void;
}): ReactNode {
  const { state, titleOf } = props;
  const now = useNow();
  const { result, job, canGoBack } = state;
  const target = goBackTarget(state);
  if (result === null || firstCard(state).kind === 'failed') return null;
  // The server also gives a reason when there is nothing to go back from, after a failed update.
  const refused =
    !isWeb(result) &&
    canGoBack === null &&
    job === null &&
    result.outcome === 'updated' &&
    state.goBackRefused !== ''
      ? state.goBackRefused
      : null;
  const failed = result.outcome === 'failed' || result.outcome === 'went-back';
  return (
    <section className="rumo-settings-card rumo-update-card" aria-labelledby="last-update">
      <div className="rumo-update-head-text">
        <h2 id="last-update">{resultTitle(result)}</h2>
        <p className="rumo-update-line">
          {sentence(whenText(result.endedAt, now))} ·{' '}
          {isWeb(result) ? 'No task was stopped' : resultSummary(result.tasks)}
        </p>
      </div>
      {failed && result.reason !== null ? (
        <Notice tone="danger">{fullSentence(result.reason)}</Notice>
      ) : null}
      <UpdateTaskRows
        label="Tasks of the last update"
        rows={verdictRows(result.tasks)}
        titleOf={titleOf}
      />
      {target === null || job !== null || (target.part === 'server' && stopsAll(state)) ? null : (
        <div className="rumo-update-actions">
          <GoBack
            to={target.to}
            label={goBackLabel(result, target)}
            busy={props.busy}
            headingRef={props.headingRef}
            onClick={props.onBack}
          />
        </div>
      )}
      {refused === null ? null : (
        <p className="rumo-update-text rumo-settings-muted">
          {fullSentence(refused)} {BY_HAND_TEXT}
        </p>
      )}
    </section>
  );
}
