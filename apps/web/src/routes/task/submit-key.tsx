import type { ReactNode } from 'react';

import { isApplePlatform } from '../../components/platform.js';

export const isSubmitKey = (event: {
  readonly key: string;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
}): boolean => event.key === 'Enter' && (isApplePlatform() ? event.metaKey : event.ctrlKey);

export function SendHint(): ReactNode {
  const apple = isApplePlatform();
  return (
    <span className="rumo-task-hint">
      <kbd>{apple ? '⌘' : 'Ctrl'}</kbd>
      <kbd>⏎</kbd>
      sends
    </span>
  );
}
