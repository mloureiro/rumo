import { useCallback, useState } from 'react';

import { useServers } from '../servers/index.js';
import { setupSkipStore } from '../storage/index.js';

export interface SetupSkip {
  readonly skipped: boolean;
  skip(): void;
}

export function useSetupSkip(): SetupSkip {
  const serverId = useServers().active?.id ?? null;
  const [skippedHere, setSkippedHere] = useState<ReadonlySet<string>>(new Set());
  const skip = useCallback(() => {
    if (serverId === null) return;
    setupSkipStore(serverId).write(true);
    setSkippedHere((previous) => new Set(previous).add(serverId));
  }, [serverId]);
  const skipped =
    serverId !== null && (skippedHere.has(serverId) || setupSkipStore(serverId).read());
  return { skipped, skip };
}
