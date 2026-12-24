import { useCallback } from 'react';

import { useServers } from '../../servers/index.js';
import type { BoardCard } from '../../tasks/card-model.js';

export function useOpenOnServer(): (card: BoardCard) => void {
  const { active, select } = useServers();
  return useCallback(
    ({ serverId }) => {
      if (serverId !== undefined && serverId !== active?.id) select(serverId);
    },
    [active?.id, select],
  );
}
