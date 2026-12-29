import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import { serverNamespace } from '../storage/index.js';
import { useClock } from '../time/clock.js';
import { createServerClient, type ServerClient } from '../transport/client.js';
import { observed } from '../transport/observed.js';
import type { Transport } from '../transport/types.js';
import {
  checkConnection,
  type ConnectionState,
  type ConnectionView,
  type Silence,
} from './connection.js';
import { featuresOf } from './features.js';
import { NO_REACH, heard, missed, type Reach } from './reach.js';
import type { AddResult, ServerEntry, ServerRegistry } from './registry.js';
import { hasBoundKey, transportFor, type TransportContext } from './transport-for.js';

export type ConnectionCheck = (
  server: ServerEntry,
  transport: Transport,
) => Promise<ConnectionState>;

export interface ServersValue {
  readonly ready: boolean;
  readonly servers: readonly ServerEntry[];
  readonly active: ServerEntry | null;
  readonly viewed: readonly ServerEntry[];
  readonly selection: string | null;
  select(serverId: string | null): void;
  readonly transportContext: TransportContext;
  hasAnswered(serverId: string): boolean;
  lastAnswerAt(serverId: string): number | null;
  recheck(serverId: string): void;
  clientOf(serverId: string): ServerClient | null;
  connectionOf(serverId: string): ConnectionView;
  transportOf(serverId: string): Transport | null;
  reportKeyUnknown(serverId: string): void;
  markPaired(serverId: string): void;
  addServer(input: { name: string; address: string }): Promise<AddResult>;
  renameServer(serverId: string, name: string): Promise<void>;
  removeServer(serverId: string): Promise<boolean>;
}

const ServersContext = createContext<ServersValue | null>(null);

export const useServers = (): ServersValue => {
  const value = useContext(ServersContext);
  if (value === null) throw new Error('useServers needs a ServersProvider');
  return value;
};

export interface ServersProviderProps {
  readonly registry: ServerRegistry;
  readonly context: TransportContext;
  readonly check?: ConnectionCheck;
  readonly upIntervalMs?: number;
  readonly downIntervalMs?: number;
  readonly children: ReactNode;
}

export const UP_INTERVAL_MS = 10_000;
export const DOWN_INTERVAL_MS = 3_000;
const CHECKING: ConnectionView = { state: 'checking' };

const without = <T,>(record: Record<string, T>, key: string): Record<string, T> =>
  Object.fromEntries(Object.entries(record).filter(([id]) => id !== key));

function Monitor(props: {
  readonly server: ServerEntry;
  readonly transport: Transport;
  readonly check: ConnectionCheck;
  readonly upIntervalMs: number;
  readonly downIntervalMs: number;
  readonly nonce: number;
  readonly onResult: (serverId: string, result: ConnectionState, startedAt: number) => void;
  readonly onWake: (serverId: string) => void;
}): null {
  const { server, transport, check, upIntervalMs, downIntervalMs, nonce, onResult, onWake } = props;
  const runNow = useRef<(() => void) | null>(null);
  useEffect(() => {
    let cancelled = false;
    let running = false;
    let again = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = async (): Promise<void> => {
      if (running) {
        again = true;
        return;
      }
      running = true;
      clearTimeout(timer);
      const startedAt = performance.now();
      const result = await check(server, transport);
      running = false;
      if (cancelled) return;
      onResult(server.id, result, startedAt);
      if (again) {
        again = false;
        void run();
        return;
      }
      timer = setTimeout(() => void run(), result.state === 'up' ? upIntervalMs : downIntervalMs);
    };
    runNow.current = () => void run();
    void run();
    return () => {
      cancelled = true;
      runNow.current = null;
      clearTimeout(timer);
    };
  }, [server, transport, check, upIntervalMs, downIntervalMs, onResult]);
  const seenNonce = useRef(nonce);
  useEffect(() => {
    if (nonce === seenNonce.current) return;
    seenNonce.current = nonce;
    runNow.current?.();
  }, [nonce]);
  useEffect(() => {
    const wake = (): void => {
      if (document.visibilityState !== 'hidden') onWake(server.id);
    };
    window.addEventListener('focus', wake);
    document.addEventListener('visibilitychange', wake);
    return () => {
      window.removeEventListener('focus', wake);
      document.removeEventListener('visibilitychange', wake);
    };
  }, [server.id, onWake]);
  return null;
}

export function ServerScope(props: {
  readonly server: ServerEntry;
  readonly children: ReactNode;
}): ReactNode {
  const parent = useServers();
  const { server, children } = props;
  const value = useMemo<ServersValue>(
    () => ({ ...parent, active: server, viewed: [server], selection: server.id }),
    [parent, server],
  );
  return <ServersContext.Provider value={value}>{children}</ServersContext.Provider>;
}

export function ServersProvider(props: ServersProviderProps): ReactNode {
  const { registry, context, children } = props;
  const upIntervalMs = props.upIntervalMs ?? UP_INTERVAL_MS;
  const downIntervalMs = props.downIntervalMs ?? DOWN_INTERVAL_MS;
  const [servers, setServers] = useState<ServerEntry[] | null>(null);
  const [results, setResults] = useState<Record<string, ConnectionState>>({});
  const [unknownKeys, setUnknownKeys] = useState<Record<string, true>>({});
  const [answered, setAnswered] = useState<Record<string, true>>({});
  const [silences, setSilences] = useState<Record<string, Silence>>({});
  const [nonces, setNonces] = useState<Record<string, number>>({});
  const [selected, setSelected] = useState<string | null>(null);
  const clock = useClock();
  const signing = useRef<Record<string, boolean>>({});
  const verdicts = useRef<Record<string, true>>({});
  const reaches = useRef<Record<string, Reach>>({});
  const answeredAt = useRef<Record<string, number>>({});

  const check = useMemo<ConnectionCheck>(
    () =>
      props.check ??
      ((server, transport) =>
        checkConnection({
          transport,
          hasBoundKey: () => hasBoundKey(server, context),
          ...(verdicts.current[server.id] === true ? { retryDelaysMs: [] } : {}),
        })),
    [props.check, context],
  );

  const refresh = useCallback(async () => setServers(await registry.list()), [registry]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const onWake = useCallback(
    (serverId: string) =>
      setNonces((previous) => ({ ...previous, [serverId]: (previous[serverId] ?? 0) + 1 })),
    [],
  );

  const mark = useCallback((serverId: string, silence: Silence | null) => {
    setSilences((previous) => {
      if ((previous[serverId] ?? null) === silence) return previous;
      return silence === null ? without(previous, serverId) : { ...previous, [serverId]: silence };
    });
  }, []);

  const hear = useCallback(
    (serverId: string): boolean => {
      const reach = reaches.current[serverId] ?? NO_REACH;
      reaches.current[serverId] = heard(reach, performance.now());
      answeredAt.current[serverId] = clock();
      if (reach.silence === null) return false;
      mark(serverId, null);
      return true;
    },
    [clock, mark],
  );

  const onAnswer = useCallback(
    (serverId: string) => {
      if (hear(serverId)) onWake(serverId);
    },
    [hear, onWake],
  );

  const transports = useMemo(() => {
    const plain: Record<string, Transport> = {};
    const watched: Record<string, Transport> = {};
    for (const server of servers ?? []) {
      const transport = transportFor(server, context, () => signing.current[server.id] === true);
      plain[server.id] = transport;
      watched[server.id] = observed(transport, () => onAnswer(server.id));
    }
    return { plain, watched };
  }, [servers, context, onAnswer]);

  const onResult = useCallback(
    (serverId: string, result: ConnectionState, startedAt: number) => {
      if ('server' in result) {
        verdicts.current[serverId] = true;
        signing.current[serverId] = result.server.requestSignature;
        hear(serverId);
        setResults((previous) => ({ ...previous, [serverId]: result }));
        if (result.state === 'up') setAnswered((previous) => ({ ...previous, [serverId]: true }));
        if (result.state === 'signed-out') serverNamespace(serverId).local.clear();
      } else if (verdicts.current[serverId] === true) {
        const reach = reaches.current[serverId] ?? NO_REACH;
        const next = missed(reach, result, startedAt, performance.now());
        reaches.current[serverId] = next;
        mark(serverId, next.silence);
      } else {
        setResults((previous) => ({ ...previous, [serverId]: result }));
      }
    },
    [hear, mark],
  );

  const views = useMemo(() => {
    const joined: Record<string, ConnectionView> = {};
    for (const [serverId, result] of Object.entries(results)) {
      const verdict: ConnectionState =
        result.state === 'up' && unknownKeys[serverId]
          ? { state: 'needs-pairing', server: result.server }
          : result;
      const silence = silences[serverId];
      joined[serverId] = silence === undefined ? verdict : { ...verdict, silence };
    }
    return joined;
  }, [results, silences, unknownKeys]);

  const value = useMemo<ServersValue>(() => {
    const list = servers ?? [];
    const own = list.find((server) => new URL(server.url).origin === context.pageOrigin);
    const home = context.bridge === null ? (own ?? list[0] ?? null) : (list[0] ?? null);
    const chosen = list.find((server) => server.id === selected) ?? null;
    return {
      ready: servers !== null,
      servers: list,
      active: chosen ?? home,
      viewed: chosen === null ? list : [chosen],
      selection: chosen?.id ?? null,
      select: setSelected,
      transportContext: context,
      hasAnswered: (serverId) => answered[serverId] === true,
      lastAnswerAt: (serverId) => answeredAt.current[serverId] ?? null,
      recheck: onWake,
      clientOf: (serverId) => {
        const transport = transports.watched[serverId];
        return transport === undefined
          ? null
          : createServerClient(transport, { features: featuresOf(results[serverId]) });
      },
      connectionOf: (serverId) => views[serverId] ?? CHECKING,
      transportOf: (serverId) => transports.watched[serverId] ?? null,
      reportKeyUnknown: (serverId) =>
        setUnknownKeys((previous) => ({ ...previous, [serverId]: true })),
      markPaired: (serverId) => {
        setUnknownKeys((previous) =>
          Object.fromEntries(Object.entries(previous).filter(([id]) => id !== serverId)),
        );
        onWake(serverId);
      },
      addServer: async (input) => {
        const added = await registry.add(input);
        if (added.ok) await refresh();
        return added;
      },
      renameServer: async (serverId, name) => {
        await registry.rename(serverId, name);
        await refresh();
      },
      removeServer: async (serverId) => {
        const removed = await registry.remove(serverId);
        if (removed) {
          delete verdicts.current[serverId];
          delete reaches.current[serverId];
          delete answeredAt.current[serverId];
          delete signing.current[serverId];
          setResults((previous) => without(previous, serverId));
          mark(serverId, null);
          await refresh();
        }
        return removed;
      },
    };
  }, [
    servers,
    selected,
    results,
    views,
    answered,
    transports,
    mark,
    registry,
    refresh,
    context,
    onWake,
  ]);

  return (
    <ServersContext.Provider value={value}>
      {(servers ?? []).map((server) => {
        const transport = transports.plain[server.id];
        return transport === undefined ? null : (
          <Monitor
            key={server.id}
            server={server}
            transport={transport}
            check={check}
            upIntervalMs={upIntervalMs}
            downIntervalMs={downIntervalMs}
            nonce={nonces[server.id] ?? 0}
            onResult={onResult}
            onWake={onWake}
          />
        );
      })}
      {children}
    </ServersContext.Provider>
  );
}
