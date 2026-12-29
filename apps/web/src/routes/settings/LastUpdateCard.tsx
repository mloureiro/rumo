import type { UiUpdateState } from '@rumo/contract';
import { Button } from '@mantine/core';
import type { ReactNode } from 'react';

import { ArrowCounterClockwise } from '../../components/icons.js';
import { Notice } from '../../components/index.js';
import { useNow } from '../../time/clock.js';
import {
  firstCard,
  resultSummary,
  resultTitle,
  sentence,
  fullSentence,
  whenText,
  type TitleOf,
} from '../../updates/index.js';
import { UpdateTaskRows, verdictRows } from './UpdateTaskRows.js';

export function LastUpdateCard(props: {
  readonly state: UiUpdateState;
  readonly titleOf: TitleOf;
  readonly busy: boolean;
  readonly onBack: () => void;
}): ReactNode {
  const { state, titleOf } = props;
  const now = useNow();
  const { result, job, canGoBack } = state;
  if (result === null || firstCard(state).kind === 'failed') return null;
  const failed = result.outcome === 'failed' || result.outcome === 'went-back';
  return (
    <section className="rumo-settings-card rumo-update-card" aria-labelledby="last-update">
      <div className="rumo-update-head-text">
        <h2 id="last-update">{resultTitle(result)}</h2>
        <p className="rumo-update-line">
          {sentence(whenText(result.endedAt, now))} · {resultSummary(result.tasks)}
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
      {canGoBack === null || job !== null ? null : (
        <div className="rumo-update-actions">
          <Button
            variant="default"
            className="rumo-button-accent"
            leftSection={
              <ArrowCounterClockwise size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
            }
            loading={props.busy}
            onClick={props.onBack}
          >
            {`Go back to ${canGoBack}`}
          </Button>
        </div>
      )}
    </section>
  );
}
