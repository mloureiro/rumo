import type { ReactNode } from 'react';

import { usePageTitle } from '../../components/index.js';
import { EpicStrip } from '../../epics/index.js';
import { BoardView } from './BoardView.js';

export function BoardPage(): ReactNode {
  usePageTitle('Board');
  return (
    <div className="rumo-board-page">
      <EpicStrip />
      <BoardView heading="Board" />
    </div>
  );
}
