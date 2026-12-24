import type { ReactNode } from 'react';

import { usePageTitle } from '../../components/index.js';
import { EpicLine } from '../../epics/index.js';
import { BoardView } from './BoardView.js';

export function BoardPage(): ReactNode {
  usePageTitle('Board');
  return (
    <div className="rumo-board-page">
      <EpicLine />
      <BoardView heading="Board" />
    </div>
  );
}
