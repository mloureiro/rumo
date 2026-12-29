import {
  clientTranscriptEventsRoute,
  clientTranscriptOutputRoute,
  clientTranscriptRunsRoute,
  type WireTranscriptRun,
} from '@rumo/contract';
import { bindings, open } from '@rumo/sealing';
import { Box, Button, Code, Stack, Text, UnstyledButton } from '@mantine/core';
import { useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';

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
import { boardKey, retryFirstLoad } from '../../tasks/task-list.js';
import { agoText, fullDateText, parseTime } from '../../time/format.js';
import type { TaskData } from './task-data.js';
import {
  UNREADABLE_EVENT,
  buildItems,
  decodeEvent,
  mergeEvents,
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

const inputLine = (input: unknown): string => {
  if (input === null || typeof input !== 'object' || Object.keys(input).length === 0) return '';
  const line = JSON.stringify(input);
  return line.length > 80 ? `${line.slice(0, 79)}…` : line;
};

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
    <Stack gap={4}>
      <UnstyledButton
        className="rumo-transcript-tool rumo-transcript-event"
        onClick={() => setOpened((current) => !current)}
        aria-expanded={opened}
      >
        <TerminalWindow size={ICON} weight="bold" aria-hidden="true" />
        <Caret size={ICON} weight="bold" aria-hidden="true" />
        <span className="rumo-transcript-tag">{tool.name}</span>
        <code>{summary}</code>
        {tool.result?.failed === true ? <span>(failed)</span> : null}
        {live && tool.result === null ? (
          <span className="rumo-transcript-quiet">no result yet</span>
        ) : null}
      </UnstyledButton>
      {opened ? (
        <Box ml="md">
          <Code block>{JSON.stringify(tool.input, null, 2)}</Code>
          {tool.result?.hasOutput === true ? (
            <ToolOutput data={data} taskId={taskId} runId={runId} seq={tool.result.seq} />
          ) : (
            <Text size="xs">No output was recorded.</Text>
          )}
        </Box>
      ) : null}
    </Stack>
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
                <Markdown>{item.text}</Markdown>
              )}
            </div>
          );
        }
        if (item.subagent) {
          const label = item.description ?? item.name;
          return (
            <Box
              key={item.seq}
              role="group"
              aria-label={`Subagent: ${label}`}
              className="rumo-transcript-subagent"
            >
              <span className="rumo-transcript-event rumo-transcript-quiet">
                <Robot size={ICON} weight="bold" aria-hidden="true" />
                Subagent: {label}
              </span>
              <Items items={item.children} data={data} taskId={taskId} runId={runId} live={live} />
            </Box>
          );
        }
        return (
          <ToolCall
            key={item.seq}
            tool={item}
            data={data}
            taskId={taskId}
            runId={runId}
            live={live}
          />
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
      const answer = await callRoute(client, clientTranscriptRunsRoute, { id: taskId }, { signal });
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
                        {runMeta(run, started, now, live && run.id === newest)}
                      </span>
                    </UnstyledButton>
                  </li>
                );
              })}
            </ul>
            <Button
              className="rumo-task-text-action"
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
