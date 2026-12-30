import type { FeedAction } from '@rumo/contract';
import { Button } from '@mantine/core';
import { useId, useState, type MouseEvent, type ReactNode } from 'react';
import { Link } from 'react-router';

import {
  CaretDown,
  CaretRight,
  Check,
  LockSimple,
  PaperPlaneRight,
  Pause,
  Play,
  Prohibit,
  Question,
  Repeat,
  Warning,
  WifiSlash,
} from '../../components/icons.js';
import {
  FormFailure,
  LoadFailed,
  LoadingShape,
  Notice,
  StatusBadge,
} from '../../components/index.js';
import {
  CLI_LOOKS,
  awayWord,
  RevokedTag,
  machineHref,
  useMachinePresence,
  type PresentMachine,
} from '../../components/machines/index.js';
import { useRunsOnData } from '../../components/runs-on/index.js';
import { notOffered } from '../../servers/index.js';
import { agoText, spanText } from '../../time/format.js';
import {
  feedCount,
  feedGroups,
  feedLabel,
  lastRunSummary,
  type RunState,
} from './automation-model.js';
import { ACTION_LABEL, type FeedsData } from './feed-data.js';
import './automation.css';
import { requestKey, type Feed, type MachineFeeds } from './feed-model.js';
import { FeedRuns } from './FeedRuns.js';

export const NO_FEEDS = 'No machine publishes feeds.';
export const NO_FEEDS_SERVER = notOffered('feeds');
export const UNREADABLE_FEEDS = 'The feeds of this machine cannot be read here.';
export const unreadableOn = (machine: string): string =>
  `The feeds of ${machine} cannot be read here. They were sealed with another key.`;
export const PROJECT_NOTE = 'Feeds are not filtered by project.';

const ICON = 'var(--rumo-icon-sm)';

const RUN_ICONS: Readonly<Record<RunState, ReactNode>> = {
  ok: <Check size={ICON} weight="bold" aria-hidden="true" />,
  failed: <Warning size={ICON} weight="bold" aria-hidden="true" />,
  invalid: <Prohibit size={ICON} weight="bold" aria-hidden="true" />,
};

const isFeedAction = (value: string | undefined): value is FeedAction =>
  value === 'run' || value === 'pause' || value === 'resume';

const guard = (event: MouseEvent<HTMLButtonElement>, act: () => void): void => {
  if (event.currentTarget.getAttribute('aria-disabled') === 'true') return;
  act();
};

function FeedRow(props: {
  readonly feed: Feed;
  readonly machine: string;
  readonly requests: readonly string[];
  readonly failed: string | null;
  readonly refusal: string | undefined;
  readonly onMachinePage: boolean;
  readonly open: boolean;
  readonly now: number;
  readonly onToggle: () => void;
  readonly onRequest: (action: 'run' | 'pause' | 'resume') => void;
}): ReactNode {
  const { feed, machine, requests, refusal, open, now } = props;
  const reasonId = useId();
  const regionId = useId();
  const pending = requests.some((request) => request.endsWith(`:${feed.id}`));
  const summary = lastRunSummary(feed, now);
  const toggleAction: FeedAction = feed.paused ? 'resume' : 'pause';
  const sentAction = requests.find((request) => request.endsWith(`:${feed.id}`))?.split(':')[0];
  const sent =
    !props.onMachinePage || !isFeedAction(sentAction)
      ? 'Request sent'
      : `${ACTION_LABEL[sentAction]} sent. ${machine} ${sentAction === 'run' ? 'runs it' : 'applies it'} on its next check.`;
  const label = feedLabel(feed);
  const reasons: readonly string[] =
    refusal !== undefined
      ? [refusal]
      : [toggleAction, 'run' as FeedAction]
          .filter((action) => requests.includes(requestKey(action, feed.id)))
          .map((action) => `${ACTION_LABEL[action]}: Request sent`);
  const inert = (action: FeedAction) =>
    refusal !== undefined || requests.includes(requestKey(action, feed.id))
      ? { 'aria-disabled': true, 'data-disabled': true, 'aria-describedby': reasonId }
      : {};
  return (
    <li className="rumo-feed" data-open={open ? '' : undefined}>
      {open && refusal !== undefined ? (
        <div className="rumo-feed-refused">
          <Notice tone="danger">{refusal}</Notice>
        </div>
      ) : null}
      <div className="rumo-feed-row">
        <button
          type="button"
          className="rumo-feed-toggle"
          aria-expanded={open}
          aria-controls={open ? regionId : undefined}
          aria-label={`${open ? 'Hide' : 'Show'} runs of ${feed.name}`}
          onClick={props.onToggle}
        >
          {open ? (
            <CaretDown size={ICON} weight="bold" aria-hidden="true" />
          ) : (
            <CaretRight size={ICON} weight="bold" aria-hidden="true" />
          )}
          <span>{label.text}</span>
        </button>
        <div className="rumo-feed-info">
          {label.name === null ? null : <span className="rumo-feed-name">{label.name}</span>}
          {feed.everyMs === null ? null : <span>Every {spanText(feed.everyMs)}</span>}
          {feed.paused ? <StatusBadge status="paused" shape="tag" /> : null}
          {summary.state === 'never' ? (
            <span>{summary.text}</span>
          ) : (
            <span>
              {summary.text},{' '}
              <span className="rumo-run-outcome" data-state={summary.state}>
                {RUN_ICONS[summary.state]}
                {summary.outcome}
              </span>
            </span>
          )}
          <span className="rumo-feed-pending" role="status">
            {pending ? (
              <span className="rumo-feed-sent">
                <PaperPlaneRight size={ICON} weight="bold" aria-hidden="true" />
                <span>{sent}</span>
              </span>
            ) : null}
          </span>
        </div>
        <div className="rumo-feed-actions">
          <div className="rumo-auto-buttons">
            <Button
              size="xs"
              variant="default"
              {...inert(toggleAction)}
              aria-label={`${feed.paused ? 'Resume' : 'Pause'} ${feed.name}`}
              leftSection={
                feed.paused ? (
                  <Repeat size={ICON} weight="bold" aria-hidden="true" />
                ) : (
                  <Pause size={ICON} weight="bold" aria-hidden="true" />
                )
              }
              onClick={(event) => guard(event, () => props.onRequest(toggleAction))}
            >
              {feed.paused ? 'Resume' : 'Pause'}
            </Button>
            <Button
              size="xs"
              variant="default"
              {...inert('run')}
              aria-label={`Run now ${feed.name}`}
              leftSection={<Play size={ICON} weight="bold" aria-hidden="true" />}
              onClick={(event) => guard(event, () => props.onRequest('run'))}
            >
              Run now
            </Button>
          </div>
          {reasons.length === 0 ? null : (
            <div id={reasonId} className="rumo-auto-reasons">
              {reasons.map((reason) => (
                <span key={reason} className="rumo-auto-reason">
                  {reason}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
      <FormFailure reason={props.failed} />
      {open ? <FeedRuns id={regionId} feed={feed} machine={machine} now={now} /> : null}
    </li>
  );
}

function MachineHead(props: {
  readonly name: string;
  readonly info: PresentMachine | undefined;
  readonly now: number;
}): ReactNode {
  const { name, info, now } = props;
  return (
    <div className="rumo-auto-card-head">
      <h3>
        {info === undefined ? (
          name
        ) : (
          <Link className="rumo-auto-machine-link" to={machineHref(name)}>
            {name}
          </Link>
        )}
      </h3>
      {info?.online === true ? (
        <span className="rumo-auto-presence">
          <span className="rumo-auto-dot" />
          online
        </span>
      ) : null}
      {info?.online === false ? (
        <span className="rumo-auto-presence">
          <WifiSlash size={ICON} weight="bold" aria-hidden="true" />
          {awayWord(info.stopped)}
          {info.stopped || info.lastSeenAt === null
            ? ''
            : `, last seen ${agoText(info.lastSeenAt, now)}`}
        </span>
      ) : null}
      {info?.machine.clientStatus === 'incompatible' ? (
        <span className="rumo-auto-presence rumo-auto-incompatible">
          {info.online === null ? null : <span aria-hidden="true">·</span>}
          <Warning size={ICON} weight="bold" aria-hidden="true" />
          <span>{CLI_LOOKS.incompatible.label}</span>
        </span>
      ) : null}
    </div>
  );
}

export function UnreadableFeeds(props: { readonly children: string }): ReactNode {
  return (
    <p className="rumo-auto-card-body rumo-auto-unreadable">
      <LockSimple size={ICON} weight="bold" aria-hidden="true" />
      <span>{props.children}</span>
    </p>
  );
}

function RevokedGroup(props: {
  readonly present: PresentMachine;
  readonly now: number;
}): ReactNode {
  const { machine, lastSeenAt } = props.present;
  return (
    <section className="rumo-auto-card" aria-label={machine.name}>
      <div className="rumo-auto-card-head">
        <h3>
          <Link className="rumo-auto-machine-link" to={machineHref(machine.name)}>
            {machine.name}
          </Link>
        </h3>
        <RevokedTag machine={machine} />
        <span className="rumo-auto-presence">
          {lastSeenAt === null ? (
            <>
              <Question size={ICON} weight="bold" aria-hidden="true" />
              Never seen
            </>
          ) : (
            `Last seen ${agoText(lastSeenAt, props.now)}`
          )}
        </span>
      </div>
      <UnreadableFeeds>{UNREADABLE_FEEDS}</UnreadableFeeds>
    </section>
  );
}

function MachineGroup(props: {
  readonly group: MachineFeeds;
  readonly info: PresentMachine | undefined;
  readonly now: number;
  readonly data: FeedsData;
  readonly head: boolean;
  readonly refusal: string | undefined;
}): ReactNode {
  const { group, info, now, data, head, refusal } = props;
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const toggle = (id: string): void =>
    setOpened((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  return (
    <section className={head ? 'rumo-auto-card' : undefined} aria-label={group.name}>
      {head ? <MachineHead name={group.name} info={info} now={now} /> : null}
      {group.readable ? (
        <ul className="rumo-feed-list">
          {group.feeds.map((feed) => (
            <FeedRow
              key={feed.id}
              feed={feed}
              machine={group.name}
              requests={group.requests}
              refusal={refusal}
              onMachinePage={!head}
              failed={
                data.failedRequest?.key.machine === group.name &&
                data.failedRequest.key.id === feed.id
                  ? data.failedRequest.sentence
                  : null
              }
              open={opened.has(feed.id)}
              now={now}
              onToggle={() => toggle(feed.id)}
              onRequest={(action) => data.request(group.name, action, feed.id)}
            />
          ))}
        </ul>
      ) : (
        <UnreadableFeeds>{head ? UNREADABLE_FEEDS : unreadableOn(group.name)}</UnreadableFeeds>
      )}
    </section>
  );
}

export function FeedList(props: {
  readonly data: FeedsData | null;
  readonly machine: string | null;
  readonly now: number;
  readonly machineHead?: boolean;
  readonly empty?: ReactNode;
}): ReactNode {
  const {
    data,
    machine,
    now,
    machineHead = true,
    empty = <p className="rumo-auto-note">{NO_FEEDS}</p>,
  } = props;
  const presence = useMachinePresence();
  const machines = presence.machines ?? [];
  const { refusals } = useRunsOnData('');
  if (data === null) return null;
  if (!data.offered) return <p className="rumo-auto-note">{NO_FEEDS_SERVER}</p>;
  const groups = data.machines === undefined ? [] : feedGroups(data.machines, machine);
  const revoked =
    machineHead && machine === null && data.machines !== undefined ? presence.revoked : [];
  return (
    <>
      {data.failed ? (
        <LoadFailed onRetry={data.retry}>The feeds could not be loaded.</LoadFailed>
      ) : null}
      {data.machines === undefined && !data.failed ? <LoadingShape shape="rows" /> : null}
      {data.machines !== undefined && groups.length + revoked.length === 0 ? empty : null}
      {groups.length + revoked.length === 0 ? null : (
        <div className={machineHead ? 'rumo-auto-cards' : 'rumo-auto-list'}>
          {groups.map((group) => (
            <MachineGroup
              key={group.name}
              group={group}
              info={machines.find((candidate) => candidate.machine.name === group.name)}
              now={now}
              data={data}
              head={machineHead}
              refusal={refusals.get(group.name)}
            />
          ))}
          {revoked.map((present) => (
            <RevokedGroup key={present.machine.name} present={present} now={now} />
          ))}
        </div>
      )}
    </>
  );
}

export function FeedsSection(props: {
  readonly data: FeedsData | null;
  readonly machine: string | null;
  readonly projectSelected: boolean;
  readonly now: number;
}): ReactNode {
  const { data, machine, projectSelected, now } = props;
  const groups = data?.machines === undefined ? null : feedGroups(data.machines, machine);
  return (
    <section
      className="rumo-auto-section"
      aria-labelledby="rumo-auto-feeds"
      aria-busy={
        data !== null && data.offered && !data.failed && data.machines === undefined
          ? 'true'
          : undefined
      }
    >
      <div className="rumo-auto-head">
        <h2 id="rumo-auto-feeds">Feeds</h2>
        {groups === null || groups.every((group) => group.feeds.length === 0) ? null : (
          <span className="rumo-auto-count">{feedCount(groups, machine)}</span>
        )}
      </div>
      {projectSelected ? <Notice tone="info">{PROJECT_NOTE}</Notice> : null}
      {data?.offered === false ? null : (
        <p className="rumo-auto-caption">
          Defined in each machine&apos;s <code>config.yaml</code>, so read-only here. Pause and Run
          now reach the machine on its next check.
        </p>
      )}
      <FeedList data={data} machine={machine} now={now} />
    </section>
  );
}
