import type { ReactNode } from 'react';

import { submitKeys } from '../../components/platform.js';

export function SendHint(): ReactNode {
  const [modifier, enter] = submitKeys();
  return (
    <span className="rumo-task-hint">
      <kbd>{modifier}</kbd>
      <kbd>{enter}</kbd>
      sends
    </span>
  );
}
