import { useCallback } from 'react';

import { useServers } from '../../servers/index.js';
import type { BoardCard } from '../../tasks/card-model.js';

export function useOpenOnServer(card: BoardCard): () => void {
  const { active, select } = useServers();
  const { serverId } = card;
  return useCallback(() => {
    if (serverId !== undefined && serverId !== active?.id) select(serverId);
  }, [serverId, active?.id, select]);
}
