import type { ReactNode } from 'react';

import { FeedList, useFeeds } from '../automation/index.js';
import { useNow } from '../board/clock.js';

export function FeedsPanel(): ReactNode {
  const data = useFeeds();
  const now = useNow();
  return (
    <div className="rumo-auto-settings">
      <FeedList data={data} machine={null} now={now} />
    </div>
  );
}
