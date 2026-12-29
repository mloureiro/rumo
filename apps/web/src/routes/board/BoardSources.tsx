import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';

import { SignInPage } from '../../auth/index.js';
import { ServerStatePanel, panelFor } from '../../components/index.js';
import { KeyGate } from '../../keys/index.js';
import { PairingPanel } from '../../pairing/index.js';
import { ServerScope, useServers, type ServerEntry } from '../../servers/index.js';
import { useClosedCards, type ClosedCards, type ClosedRead } from '../../tasks/closed-cards.js';
import { useBoardData, type BoardData } from './board-data.js';
import { nameClosedBlockers } from './closed-blockers.js';

export type SourceData = BoardData & { readonly closed: ClosedCards };

type Report = (serverId: string, data: SourceData | null) => void;

function useSourceData(closedRead: ClosedRead): SourceData | null {
  const data = useBoardData();
  const closed = useClosedCards(closedRead);
  return useMemo(() => {
    if (data === null) return null;
    const cards =
      data.cards === undefined || closed.cards === undefined
        ? data.cards
        : nameClosedBlockers(data.cards, closed.cards);
    return { ...data, cards, closed };
  }, [data, closed]);
}

interface FeedProps {
  readonly report: Report;
  readonly closedRead: ClosedRead;
}

function Feeder(props: FeedProps & { readonly serverId: string }): null {
  const { serverId, report } = props;
  const data = useSourceData(props.closedRead);
  useEffect(() => {
    report(serverId, data);
  }, [serverId, report, data]);
  useEffect(() => () => report(serverId, null), [serverId, report]);
  return null;
}

function Pane(props: FeedProps & { readonly server: ServerEntry }): ReactNode {
  const { server, report } = props;
  const { connectionOf, hasAnswered } = useServers();
  const view = connectionOf(server.id);
  if (view.state === 'signed-out')
    return <SignInPage server={server} signedOut={hasAnswered(server.id)} />;
  if (view.state === 'needs-pairing') return <PairingPanel server={server} />;
  const panel = panelFor(view);
  if (panel !== null) return <ServerStatePanel content={panel} />;
  if (view.state !== 'up') return null;
  return (
    <KeyGate>
      <Feeder serverId={server.id} report={report} closedRead={props.closedRead} />
    </KeyGate>
  );
}

type Render = (sources: readonly SourceData[], several: boolean) => ReactNode;

interface SourcesProps {
  readonly children: Render;
  readonly closedRead: ClosedRead;
}

function SingleSource(props: SourcesProps): ReactNode {
  const data = useSourceData(props.closedRead);
  return data === null ? null : props.children([data], false);
}

function MultiSources(props: SourcesProps): ReactNode {
  const { viewed } = useServers();
  const [reported, setReported] = useState<Readonly<Record<string, SourceData>>>({});
  const report = useCallback<Report>((serverId, data) => {
    setReported((current) => {
      if (data === null)
        return serverId in current
          ? Object.fromEntries(Object.entries(current).filter(([id]) => id !== serverId))
          : current;
      return current[serverId] === data ? current : { ...current, [serverId]: data };
    });
  }, []);
  const sources = viewed.flatMap((server) => reported[server.id] ?? []);
  return (
    <>
      {viewed.map((server) => (
        <ServerScope key={server.id} server={server}>
          <Pane server={server} report={report} closedRead={props.closedRead} />
        </ServerScope>
      ))}
      {sources.length === 0 ? null : props.children(sources, true)}
    </>
  );
}

export function BoardSources(props: {
  readonly children: Render;
  readonly closedRead: ClosedRead;
}): ReactNode {
  const { viewed } = useServers();
  const { closedRead } = props;
  return viewed.length > 1 ? (
    <MultiSources closedRead={closedRead}>{props.children}</MultiSources>
  ) : (
    <SingleSource closedRead={closedRead}>{props.children}</SingleSource>
  );
}
