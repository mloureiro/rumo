import type { FeedAction } from '@rumo/contract';
import { ActionIcon, Button, Menu } from '@mantine/core';
import { useId, useState, type MouseEvent, type ReactNode } from 'react';
import { Link } from 'react-router';

import {
  CaretDown,
  CaretRight,
  CheckCircle,
  Desktop,
  DotsThree,
  Lightning,
  Pause,
  Play,
  Plugs,
  Repeat,
  Rss,
  WarningCircle,
  WifiSlash,
} from '../../components/icons.js';
import {
  FormFailure,
  LoadFailed,
  LoadingShape,
  StatusBadge,
  usePhone,
} from '../../components/index.js';
import { LookBadge } from '../../components/LookBadge.js';
import {
  machineHref,
  useMachinePresence,
  type PresentMachine,
  CLI_LOOKS,
} from '../../components/machines/index.js';
import { notOffered } from '../../servers/index.js';
import { agoText, spanText } from '../../time/format.js';
import { feedCount, feedGroups, lastRunSummary } from './automation-model.js';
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

const ICON = 'var(--rumo-icon-md)';

const isFeedAction = (value: string | undefined): value is FeedAction =>
  value === 'run' || value === 'pause' || value === 'resume';

const inert = (pending: boolean) =>
  pending ? { 'aria-disabled': true, 'data-disabled': true } : {};

const guard = (event: MouseEvent<HTMLButtonElement>, act: () => void): void => {
  if (event.currentTarget.getAttribute('aria-disabled') === 'true') return;
  act();
};

function FeedRow(props: {
  readonly feed: Feed;
  readonly machine: string;
  readonly requests: readonly string[];
  readonly failed: string | null;
  readonly onMachinePage: boolean;
  readonly open: boolean;
  readonly now: number;
  readonly onToggle: () => void;
  readonly onRequest: (action: 'run' | 'pause' | 'resume') => void;
}): ReactNode {
  const { feed, machine, requests, open, now } = props;
  const menu = usePhone();
  const regionId = useId();
  const pending = requests.some((request) => request.endsWith(`:${feed.id}`));
  const summary = lastRunSummary(feed, now);
  const toggleAction = feed.paused ? 'resume' : 'pause';
  const sentAction = requests.find((request) => request.endsWith(`:${feed.id}`))?.split(':')[0];
  const sent =
    !props.onMachinePage || !isFeedAction(sentAction)
      ? 'Request sent'
      : `${ACTION_LABEL[sentAction]} sent. ${machine} ${sentAction === 'run' ? 'runs it' : 'applies it'} on its next check.`;
  return (
    <li className="rumo-feed" data-open={open ? '' : undefined}>
      <div className="rumo-feed-row" data-menu={menu ? '' : undefined}>
        <div className="rumo-feed-main">
          <div className="rumo-feed-title">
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
              <span className="rumo-feed-name">{feed.name}</span>
            </button>
            {feed.paused ? <StatusBadge status="paused" /> : null}
            <span className="rumo-feed-pending" role="status">
              {pending ? sent : ''}
            </span>
          </div>
          <div className="rumo-feed-meta">
            {menu || feed.integration === null || feed.action === null ? null : (
              <span>
                <Plugs size={ICON} weight="bold" aria-hidden="true" />
                {feed.integration} › {feed.action}
              </span>
            )}
            {feed.everyMs === null ? null : (
              <span>
                <Repeat size={ICON} weight="bold" aria-hidden="true" />
                Every {spanText(feed.everyMs)}
              </span>
            )}
            <span className="rumo-feed-last" data-state={summary.state}>
              {summary.state === 'ok' ? (
                <CheckCircle size={ICON} weight="fill" aria-hidden="true" />
              ) : null}
              {summary.state === 'failed' || summary.state === 'invalid' ? (
                <WarningCircle size={ICON} weight="fill" aria-hidden="true" />
              ) : null}
              {summary.text}
            </span>
          </div>
        </div>
        {menu ? (
          <Menu position="bottom-end" width={200}>
            <Menu.Target>
              <ActionIcon
                variant="subtle"
                color="var(--rumo-text-muted)"
                size={44}
                aria-label={`Actions of ${feed.name}`}
              >
                <DotsThree size={ICON} weight="bold" aria-hidden="true" />
              </ActionIcon>
            </Menu.Target>
            <Menu.Dropdown>
              <Menu.Item
                disabled={requests.includes(requestKey(toggleAction, feed.id))}
                leftSection={
                  feed.paused ? (
                    <Play size={ICON} weight="bold" aria-hidden="true" />
                  ) : (
                    <Pause size={ICON} weight="bold" aria-hidden="true" />
                  )
                }
                onClick={() => props.onRequest(toggleAction)}
              >
                {feed.paused ? 'Resume' : 'Pause'}
              </Menu.Item>
              <Menu.Item
                disabled={requests.includes(requestKey('run', feed.id))}
                leftSection={<Lightning size={ICON} weight="bold" aria-hidden="true" />}
                onClick={() => props.onRequest('run')}
              >
                Run now
              </Menu.Item>
            </Menu.Dropdown>
          </Menu>
        ) : (
          <div className="rumo-feed-actions">
            <Button
              variant="default"
              {...inert(requests.includes(requestKey(toggleAction, feed.id)))}
              aria-label={`${feed.paused ? 'Resume' : 'Pause'} ${feed.name}`}
              leftSection={
                feed.paused ? (
                  <Play size={ICON} weight="bold" aria-hidden="true" />
                ) : (
                  <Pause size={ICON} weight="bold" aria-hidden="true" />
                )
              }
              onClick={(event) => guard(event, () => props.onRequest(toggleAction))}
            >
              {feed.paused ? 'Resume' : 'Pause'}
            </Button>
            <Button
              variant="default"
              {...inert(requests.includes(requestKey('run', feed.id)))}
              aria-label={`Run now ${feed.name}`}
              leftSection={<Lightning size={ICON} weight="bold" aria-hidden="true" />}
              onClick={(event) => guard(event, () => props.onRequest('run'))}
            >
              Run now
            </Button>
          </div>
        )}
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
    <div className="rumo-auto-group">
      {info?.online === false ? (
        <WifiSlash size={ICON} weight="bold" aria-hidden="true" />
      ) : (
        <Desktop size={ICON} weight="bold" aria-hidden="true" />
      )}
      <h3>
        {info === undefined ? (
          name
        ) : (
          <Link className="rumo-auto-machine-link" to={machineHref(name)}>
            {name}
          </Link>
        )}
      </h3>
      {info?.online === true ? <span>online</span> : null}
      {info?.online === false ? (
        <span data-offline="">
          offline
          {info.lastSeenAt === null ? '' : `, last seen ${agoText(info.lastSeenAt, now)}`}
        </span>
      ) : null}
      {info?.machine.clientStatus === 'incompatible' ? (
        <LookBadge look={CLI_LOOKS.incompatible} />
      ) : null}
    </div>
  );
}

function MachineGroup(props: {
  readonly group: MachineFeeds;
  readonly info: PresentMachine | undefined;
  readonly now: number;
  readonly data: FeedsData;
  readonly head: boolean;
}): ReactNode {
  const { group, info, now, data, head } = props;
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const toggle = (id: string): void =>
    setOpened((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  return (
    <section className="rumo-auto-machine-group" aria-label={group.name}>
      {head ? <MachineHead name={group.name} info={info} now={now} /> : null}
      {group.readable ? (
        <ul>
          {group.feeds.map((feed) => (
            <FeedRow
              key={feed.id}
              feed={feed}
              machine={group.name}
              requests={group.requests}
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
        <p className="rumo-auto-note">{head ? UNREADABLE_FEEDS : unreadableOn(group.name)}</p>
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
  const machines = useMachinePresence().machines ?? [];
  if (data === null) return null;
  if (!data.offered) return <p className="rumo-auto-note">{NO_FEEDS_SERVER}</p>;
  const groups = data.machines === undefined ? [] : feedGroups(data.machines, machine);
  return (
    <>
      {data.failed ? (
        <LoadFailed onRetry={data.retry}>The feeds could not be loaded.</LoadFailed>
      ) : null}
      {data.machines === undefined && !data.failed ? <LoadingShape shape="rows" /> : null}
      {data.machines !== undefined && groups.length === 0 ? empty : null}
      {groups.length === 0 ? null : (
        <div className="rumo-auto-list">
          {groups.map((group) => (
            <MachineGroup
              key={group.name}
              group={group}
              info={machines.find((candidate) => candidate.machine.name === group.name)}
              now={now}
              data={data}
              head={machineHead}
            />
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
        <Rss size={ICON} weight="bold" aria-hidden="true" />
        <h2 id="rumo-auto-feeds">Feeds</h2>
        {groups === null || groups.every((group) => group.feeds.length === 0) ? null : (
          <span className="rumo-auto-count">{feedCount(groups, machine)}</span>
        )}
      </div>
      {data?.offered === false ? null : (
        <p className="rumo-auto-caption">
          Defined in each machine’s <code>config.yaml</code>, so read-only here. Pause and Run now
          reach the machine on its next check.
        </p>
      )}
      {projectSelected ? <p className="rumo-auto-caption">{PROJECT_NOTE}</p> : null}
      <FeedList data={data} machine={machine} now={now} />
    </section>
  );
}
