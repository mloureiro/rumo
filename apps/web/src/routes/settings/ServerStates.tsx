import { Fragment, type ReactNode } from 'react';

import type { ConnectionView } from '../../servers/index.js';
import { isNotAnswering } from '../../servers/index.js';

export interface ServerState {
  readonly id: string;
  readonly name: string;
  readonly word: string;
  readonly view: ConnectionView;
}

const toneOf = (view: ConnectionView): 'ok' | 'silent' | 'other' => {
  if (isNotAnswering(view)) return 'silent';
  return view.state === 'up' ? 'ok' : 'other';
};

export function ServerStates(props: { readonly servers: readonly ServerState[] }): ReactNode {
  return props.servers.map((server, index) => (
    <Fragment key={server.id}>
      {index === 0 ? null : ' · '}
      {server.name}{' '}
      <span className="rumo-server-state" data-tone={toneOf(server.view)}>
        {server.word}
      </span>
    </Fragment>
  ));
}
