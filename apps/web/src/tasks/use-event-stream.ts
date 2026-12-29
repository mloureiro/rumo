import { useEffect, useRef, useState } from 'react';

import type { ServerClient } from '../transport/client.js';
import { joinEventStream } from './event-stream.js';

export type StreamState = 'unknown' | 'open' | 'down';

export function useStreamState(serverId: string, client: ServerClient | null): StreamState {
  const [state, setState] = useState<StreamState>('unknown');
  const clientRef = useRef(client);
  clientRef.current = client;
  const ready = client !== null;
  useEffect(() => {
    const current = clientRef.current;
    if (!ready || current === null) return undefined;
    return joinEventStream(serverId, current, {
      changed: () => undefined,
      state: setState,
    });
  }, [serverId, ready]);
  return state;
}
