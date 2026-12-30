import {
  clientTranscriptEventsRoute,
  clientTranscriptOutputRoute,
  clientTranscriptRunsRoute,
  type WireTranscriptRun,
} from '@rumo/contract';
import { bindings, open } from '@rumo/sealing';
import { Box, Button, Code, Stack, Text, UnstyledButton } from '@mantine/core';
import { useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { Fragment, useState, type ReactNode } from 'react';

import { callRoute } from '../../auth/api.js';
import {
  CaretDown,
  CaretRight,
  ChatText,
  Eye,
  Robot,
  TerminalWindow,
  X,
} from '../../components/icons.js';
import { loadFailed, LoadingShape, Markdown } from '../../components/index.js';
import { useServers } from '../../servers/index.js';
import { boardKey, retryFirstLoad, RUN_DIRECTORY_FEATURE } from '../../tasks/task-list.js';
import { agoText, fullDateText, parseTime } from '../../time/format.js';
import { CopyMarkdown } from './CopyMarkdown.js';
import type { TaskData } from './task-data.js';
import {
  UNREADABLE_EVENT,
  buildItems,
  decodeEvent,
  inputLine,
  mergeEvents,
  sizeText,
  type DecodedEvent,
  type ToolItem,
  type TranscriptItem,
} from './transcript-model.js';

export const TRANSCRIPT_POLL_MS = 3_000;

const ICON = 'var(--rumo-icon-md)';
const TEXT_ICONS = { text: Robot, thinking: Eye, note: ChatText } as const;

export const runMeta = (
  run: WireTranscriptRun,
  started: number | null,
  now: number,
  live: boolean,
) =>
  [
    run.machine,
    started === null ? null : `started ${agoText(started, now)}`,
    run.resumed ? 'resumed' : null,
    live ? 'live' : null,
  ]
    .filter((part) => part !== null)
    .join(' · ');

function useRunEvents(data: TaskData, taskId: string, run: string | null, live: boolean) {
  const { clientOf } = useServers();
  const queryClient = useQueryClient();
  const key = [...boardKey(data.serverId, data.keys.keyId), 'transcript', taskId, run ?? ''];
  return useQuery({
    queryKey: key,
    enabled: run !== null,
    refetchInterval: retryFirstLoad(live ? TRANSCRIPT_POLL_MS : false),
    queryFn: async ({ signal }): Promise<DecodedEvent[]> => {
      const client = clientOf(data.serverId);
      if (client === null || run === null) return [];
      let known = queryClient.getQueryData<DecodedEvent[]>(key) ?? [];
      for (;;) {
        const last = known.at(-1);
        const answer = await callRoute(
          client,
          clientTranscriptEventsRoute,
          last === undefined ? { runId: run } : { runId: run, afterSeq: String(last.seq) },
          { signal },
        );
        const fresh = answer.events.filter((event) => last === undefined || event.seq > last.seq);
        if (fresh.length === 0) return known;
        const decoded = await Promise.all(
          fresh.map((event) => decodeEvent(data.keys, taskId, run, event)),
        );
        known = mergeEvents(known, decoded);
        queryClient.setQueryData(key, known);
      }
    },
  });
}

function ToolOutput(props: {
  readonly data: TaskData;
  readonly taskId: string;
  readonly runId: string;
  readonly seq: number;
}): ReactNode {
  const { data, taskId, runId, seq } = props;
  const { clientOf } = useServers();
  const output = useQuery({
    queryKey: [...boardKey(data.serverId, data.keys.keyId), 'output', taskId, runId, seq],
    queryFn: async ({ signal }): Promise<string | null> => {
      const client = clientOf(data.serverId);
      if (client === null) return null;
      const answer = await callRoute(
        client,
        clientTranscriptOutputRoute,
        { runId, seq: String(seq) },
        { signal },
      );
      if (answer.output === null) return null;
      try {
        return await open(
          data.keys,
          bindings.transcript({ field: 'tr.output', taskId, runId, seq }),
          answer.output,
        );
      } catch {
        return UNREADABLE_EVENT;
      }
    },
  });
  if (output.isPending) return <Text size="xs">Loading output…</Text>;
  if (output.isError) return <Text size="xs">The output could not be loaded.</Text>;
  if (output.data === null) return <Text size="xs">No output was recorded.</Text>;
  return <Code block>{output.data}</Code>;
}

function OutputBox(props: {
  readonly data: TaskData;
  readonly taskId: string;
  readonly runId: string;
  readonly result: NonNullable<ToolItem['result']>;
}): ReactNode {
  const { data, taskId, runId, result } = props;
  const [opened, setOpened] = useState(false);
  const Caret = opened ? CaretDown : CaretRight;
  const label = [
    'Output',
    result.size === null ? null : sizeText(result.size),
    opened ? null : 'loads when opened',
  ].filter((part) => part !== null);
  return (
    <div className="rumo-transcript-output">
      <UnstyledButton
        className="rumo-transcript-output-toggle"
        aria-expanded={opened}
        onClick={() => setOpened((current) => !current)}
      >
        <Caret size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
        {label.join(' · ')}
      </UnstyledButton>
      {opened ? <ToolOutput data={data} taskId={taskId} runId={runId} seq={result.seq} /> : null}
    </div>
  );
}

function ToolCall(props: {
  readonly tool: ToolItem;
  readonly data: TaskData;
  readonly taskId: string;
  readonly runId: string;
  readonly live: boolean;
}): ReactNode {
  const { tool, data, taskId, runId, live } = props;
  const [opened, setOpened] = useState(false);
  const summary = inputLine(tool.input);
  const Caret = opened ? CaretDown : CaretRight;
  return (
    <div>
      <UnstyledButton
        className="rumo-transcript-tool rumo-transcript-event"
        onClick={() => setOpened((current) => !current)}
        aria-expanded={opened}
      >
        <TerminalWindow size={ICON} weight="bold" aria-hidden="true" />
        <Caret size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
        <span className="rumo-task-tag">{tool.name}</span>
        <code>
          {(summary.match(/[^/]*\/|[^/]+/gu) ?? []).map((part, index) => (
            <Fragment key={index}>
              {index === 0 ? null : <wbr />}
              {part}
            </Fragment>
          ))}
        </code>
        {tool.result?.failed === true ? (
          <span className="rumo-transcript-failed">(failed)</span>
        ) : null}
        {live && tool.result === null ? (
          <span className="rumo-transcript-quiet">
            <span className="rumo-live-dot" data-state="live" aria-hidden="true" /> no result yet
          </span>
        ) : null}
      </UnstyledButton>
      {opened ? (
        <div className="rumo-transcript-opened">
          <Code block>{JSON.stringify(tool.input, null, 2)}</Code>
          {tool.result?.hasOutput === true ? (
            <OutputBox data={data} taskId={taskId} runId={runId} result={tool.result} />
          ) : (
            <Text size="xs">No output was recorded.</Text>
          )}
        </div>
      ) : null}
    </div>
  );
}

function Items(props: {
  readonly items: readonly TranscriptItem[];
  readonly data: TaskData;
  readonly taskId: string;
  readonly runId: string;
  readonly live: boolean;
}): ReactNode {
  const { items, data, taskId, runId, live } = props;
  return (
    <Stack gap="xs">
      {items.map((item) => {
        if (item.type === 'text') {
          const Glyph = TEXT_ICONS[item.kind];
          return (
            <div key={item.seq} className="rumo-transcript-event" data-kind={item.kind}>
              <Glyph size={ICON} weight="bold" aria-hidden="true" />
              {item.kind === 'thinking' ? (
                <Text size="sm" c="dimmed" fs="italic">
                  {item.text}
                </Text>
              ) : (
                <div className="rumo-task-said">
                  <Markdown>{item.text}</Markdown>
                  {item.text === '' ? null : (
                    <div className="rumo-task-actions">
                      <CopyMarkdown
                        text={item.text}
                        what={item.kind === 'text' ? 'reply' : 'note'}
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        }
        const call = (
          <ToolCall
            key={item.seq}
            tool={item}
            data={data}
            taskId={taskId}
            runId={runId}
            live={live}
          />
        );
        if (!item.subagent) return call;
        const label = item.agent === null ? 'Subagent' : `Subagent: ${item.agent}`;
        return (
          <Fragment key={item.seq}>
            {call}
            <div role="group" aria-label={label} className="rumo-transcript-subagent">
              <span className="rumo-transcript-event rumo-transcript-quiet">
                <Robot size={ICON} weight="bold" aria-hidden="true" />
                {label}
              </span>
              <Items items={item.children} data={data} taskId={taskId} runId={runId} live={live} />
            </div>
          </Fragment>
        );
      })}
    </Stack>
  );
}

function Events(props: {
  readonly data: TaskData;
  readonly taskId: string;
  readonly runId: string;
  readonly live: boolean;
}): ReactNode {
  const { data, taskId, runId, live } = props;
  const events = useRunEvents(data, taskId, runId, live);
  if (loadFailed(events)) return <Text size="sm">The run could not be loaded.</Text>;
  if (events.data === undefined) return <LoadingShape shape="rows" />;
  const items = buildItems(events.data);
  if (items.length === 0) return <Text size="sm">This run has no events yet.</Text>;
  return <Items items={items} data={data} taskId={taskId} runId={runId} live={live} />;
}

const byStart = (runs: readonly WireTranscriptRun[]): WireTranscriptRun[] =>
  [...runs].sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));

export function useRuns(
  data: TaskData,
  taskId: string,
  enabled: boolean,
  polling: boolean,
): UseQueryResult<WireTranscriptRun[]> {
  const { clientOf } = useServers();
  return useQuery({
    queryKey: [...boardKey(data.serverId, data.keys.keyId), 'runs', taskId],
    enabled,
    refetchInterval: retryFirstLoad(polling ? TRANSCRIPT_POLL_MS : false),
    queryFn: async ({ signal }): Promise<WireTranscriptRun[]> => {
      const client = clientOf(data.serverId);
      if (client === null) return [];
      const answer = await callRoute(
        client,
        clientTranscriptRunsRoute,
        {
          id: taskId,
          ...(data.features.includes(RUN_DIRECTORY_FEATURE)
            ? { withDirectory: 'true' as const }
            : {}),
        },
        { signal },
      );
      return byStart(answer.runs);
    },
  });
}

export function RunsTab(props: {
  readonly data: TaskData;
  readonly taskId: string;
  readonly live: boolean;
  readonly runs: UseQueryResult<WireTranscriptRun[]>;
  readonly chosen: string | null;
  readonly named: boolean;
  readonly now: number;
  readonly onChoose: (runId: string) => void;
  readonly onClose: () => void;
}): ReactNode {
  const { data, taskId, live, runs, chosen, now, onChoose, onClose } = props;
  const list = runs.data ?? [];
  const known = chosen !== null && list.some((run) => run.id === chosen);
  const newest = list.at(-1)?.id ?? null;
  const selected = known ? chosen : newest;

  return (
    <Box
      component="section"
      aria-label={props.named ? 'Runs' : undefined}
      className="rumo-task-runs"
    >
      <Stack gap="sm">
        {runs.isPending && !loadFailed(runs) ? <LoadingShape shape="rows" /> : null}
        {loadFailed(runs) ? <Text size="sm">The runs could not be loaded.</Text> : null}
        {runs.isSuccess && list.length === 0 ? (
          <Text size="sm">This task has no recorded runs.</Text>
        ) : null}
        {list.length > 0 ? (
          <div className="rumo-task-runs-head">
            <ul aria-label="Recorded runs" className="rumo-task-runs-list">
              {list.map((run, index) => {
                const started = parseTime(run.startedAt);
                return (
                  <li key={run.id}>
                    <UnstyledButton
                      className="rumo-transcript-run"
                      aria-current={run.id === selected ? 'true' : undefined}
                      title={started === null ? undefined : fullDateText(started)}
                      onClick={() => onChoose(run.id)}
                    >
                      <b>{`Run ${index + 1}`}</b>
                      <span className="rumo-transcript-quiet">
                        {runMeta(run, started, now, false)}
                      </span>
                      {live && run.id === newest ? (
                        <span className="rumo-transcript-quiet">
                          <span className="rumo-live-dot" data-state="live" aria-hidden="true" />{' '}
                          live
                        </span>
                      ) : null}
                    </UnstyledButton>
                  </li>
                );
              })}
            </ul>
            <Button
              className="rumo-task-slim-button"
              size="compact-sm"
              variant="default"
              leftSection={<X size={ICON} weight="bold" aria-hidden="true" />}
              onClick={onClose}
            >
              Close
            </Button>
          </div>
        ) : null}
        {selected === null ? null : (
          <Events
            key={selected}
            data={data}
            taskId={taskId}
            runId={selected}
            live={live && selected === newest}
          />
        )}
      </Stack>
    </Box>
  );
}
