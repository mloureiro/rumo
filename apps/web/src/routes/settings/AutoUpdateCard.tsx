import type { UiUpdateState } from '@rumo/contract';
import { Loader, Switch } from '@mantine/core';
import type { ReactNode } from 'react';

import { Notice } from '../../components/index.js';
import {
  actionFailure,
  fullSentence,
  switchReason,
  trustText,
  useUpdateAction,
} from '../../updates/index.js';

export const AUTO_LABEL = 'Update by itself';
export const AUTO_TEXT =
  'A new version of the server waits until no task is running on this Mac, then installs. Tasks keep starting while it waits. A new browser client installs at once: nothing restarts and no task stops.';

export function AutoUpdateCard(props: {
  readonly serverId: string | null;
  readonly state: UiUpdateState;
  readonly byHand: string;
}): ReactNode {
  const { state } = props;
  const change = useUpdateAction(props.serverId);
  // A read that answers before the change does would otherwise flip the switch back.
  const on = change.isPending ? change.variables === 'auto-on' : state.auto === true;
  const failure = change.isPending ? null : actionFailure(change.variables, change.error, state);
  const reason = on && !change.isPending ? switchReason(state, props.byHand) : null;

  return (
    <div className="rumo-settings-card">
      <Switch
        size="md"
        label={AUTO_LABEL}
        checked={on}
        aria-busy={change.isPending}
        thumbIcon={change.isPending ? <Loader size={10} /> : undefined}
        onChange={(event) => {
          // Disabling the switch for the wait would take the focus from it.
          if (!change.isPending)
            change.mutate(event.currentTarget.checked ? 'auto-on' : 'auto-off');
        }}
      />
      {failure === null ? null : <Notice tone="danger">{fullSentence(failure)}</Notice>}
      <p className="rumo-settings-note">{AUTO_TEXT}</p>
      <p className="rumo-update-line">{trustText(state)}</p>
      {reason === null ? null : reason.muted ? (
        <p className="rumo-update-line">{reason.text}</p>
      ) : (
        <Notice tone="warn">{reason.text}</Notice>
      )}
    </div>
  );
}
