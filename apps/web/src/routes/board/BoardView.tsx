import { Title, VisuallyHidden } from '@mantine/core';
import { useCallback, useState, type ReactNode } from 'react';

import { useLayoutTier } from '../../components/layout-tier.js';
import { Board, type ExpandedSections } from './Board.js';
import { BoardSources } from './BoardSources.js';
import { useColumnStates } from './column-state.js';

const COLLAPSED_SECTIONS: ExpandedSections = { done: false, closed: false };

export function BoardView(props: { readonly heading: string }): ReactNode {
  const tier = useLayoutTier();
  const { states } = useColumnStates();
  const [expanded, setExpanded] = useState(COLLAPSED_SECTIONS);
  const expand = useCallback(
    (section: keyof ExpandedSections, open: boolean) =>
      setExpanded((current) => ({ ...current, [section]: open })),
    [],
  );
  const closedShown = tier === 'phone' ? expanded.closed : states.closed !== 'rail';
  return (
    <>
      <VisuallyHidden>
        <Title order={1}>{props.heading}</Title>
      </VisuallyHidden>
      <BoardSources closedRead={closedShown ? 'live' : 'counted'}>
        {(sources, several) => (
          <Board
            sources={sources}
            expanded={expanded}
            onExpand={expand}
            {...(several ? { showServers: true } : {})}
          />
        )}
      </BoardSources>
    </>
  );
}
