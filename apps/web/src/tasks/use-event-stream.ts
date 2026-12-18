import { useEffect, useRef, useState } from 'react';

import type { ServerClient } from '../transport/client.js';
import { joinEventStream } from './event-stream.js';

export type StreamState = 'unknown' | 'open' | 'down';

export function useEventStream(
  serverId: string,
  client: ServerClient | null,
  onChanged: () => void,
): StreamState {
  const [state, setState] = useState<StreamState>('unknown');
  const changed = useRef(onChanged);
  changed.current = onChanged;
  const clientRef = useRef(client);
  clientRef.current = client;
  const ready = client !== null;
  useEffect(() => {
    const current = clientRef.current;
    if (!ready || current === null) return undefined;
    return joinEventStream(serverId, current, {
      changed: () => changed.current(),
      state: setState,
    });
  }, [serverId, ready]);
  return state;
}

export const ignoreChange = (): void => undefined;

export const useStreamState = (serverId: string, client: ServerClient | null): StreamState =>
  useEventStream(serverId, client, ignoreChange);
