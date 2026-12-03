import { Title, VisuallyHidden } from '@mantine/core';
import type { ReactNode } from 'react';

import { Board } from './Board.js';
import { BoardSources } from './BoardSources.js';

export function BoardView(props: { readonly heading: string }): ReactNode {
  return (
    <>
      <VisuallyHidden>
        <Title order={1}>{props.heading}</Title>
      </VisuallyHidden>
      <BoardSources>
        {(sources, several) => (
          <Board sources={sources} {...(several ? { showServers: true } : {})} />
        )}
      </BoardSources>
    </>
  );
}
