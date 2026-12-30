import { Title, VisuallyHidden } from '@mantine/core';
import { useCallback, useState, type ReactNode } from 'react';

import { useLayoutTier } from '../../components/layout-tier.js';
import { useClosedEpicId } from '../../epics/index.js';
import { Board, type ExpandedSections } from './Board.js';
import { BoardSources } from './BoardSources.js';
import type { BoardBox } from './boxes.js';
import { useClosedEpicColumns, useColumnStates, type ColumnStateControls } from './column-state.js';

const COLLAPSED_SECTIONS: ExpandedSections = { done: false, closed: false };

const CLOSED_EPIC_SECTIONS: ExpandedSections = {
  'needs-me': false,
  running: false,
  waiting: false,
  todo: false,
  proposals: false,
  backlog: false,
  done: false,
  closed: true,
};

function BoardOf(props: {
  readonly columns: ColumnStateControls;
  readonly sections: ExpandedSections;
}): ReactNode {
  const tier = useLayoutTier();
  const { columns } = props;
  const [expanded, setExpanded] = useState(props.sections);
  const expand = useCallback(
    (section: BoardBox, open: boolean) =>
      setExpanded((current) => ({ ...current, [section]: open })),
    [],
  );
  const closedShown =
    tier === 'phone' ? expanded.closed === true : columns.states.closed !== 'rail';
  return (
    <BoardSources closedRead={closedShown ? 'live' : 'counted'}>
      {(sources, several) => (
        <Board
          sources={sources}
          columns={columns}
          expanded={expanded}
          onExpand={expand}
          {...(several ? { showServers: true } : {})}
        />
      )}
    </BoardSources>
  );
}

function OpenBoard(): ReactNode {
  return <BoardOf columns={useColumnStates()} sections={COLLAPSED_SECTIONS} />;
}

function ClosedEpicBoard(): ReactNode {
  return <BoardOf columns={useClosedEpicColumns()} sections={CLOSED_EPIC_SECTIONS} />;
}

export function BoardView(props: { readonly heading: string }): ReactNode {
  const closedEpicId = useClosedEpicId();
  return (
    <>
      <VisuallyHidden>
        <Title order={1}>{props.heading}</Title>
      </VisuallyHidden>
      {closedEpicId === null ? <OpenBoard /> : <ClosedEpicBoard key={closedEpicId} />}
    </>
  );
}
