import { clientTranscriptContextRoute } from '@rumo/contract';
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';

import { callRoute } from '../../auth/api.js';
import { useServers } from '../../servers/index.js';
import { boardKey } from '../../tasks/task-list.js';
import {
  AUTO_COMPACT_PERCENT,
  CONTEXT_FEATURE,
  readContext,
  tokensText,
  type ContextLimit,
  type ContextUsage,
} from '../../tasks/context-model.js';
import { contextSummary } from './details-model.js';
import type { TaskData } from './task-data.js';

export const CONTEXT_POLL_MS = 3_000;

export function useContextUsage(
  data: TaskData,
  taskId: string,
  live: boolean,
): ContextUsage | null {
  const { clientOf } = useServers();
  const usage = useQuery({
    queryKey: [...boardKey(data.serverId, data.keys.keyId), 'context', taskId],
    enabled: data.features.includes(CONTEXT_FEATURE),
    refetchInterval: live ? CONTEXT_POLL_MS : false,
    queryFn: async ({ signal }): Promise<ContextUsage | null> => {
      const client = clientOf(data.serverId);
      if (client === null) return null;
      const answer = await callRoute(
        client,
        clientTranscriptContextRoute,
        { id: taskId },
        { signal },
      );
      return readContext(data.keys, taskId, answer.context);
    },
  });
  return usage.data ?? null;
}

function ContextMeter(props: { readonly limit: ContextLimit }): ReactNode {
  const { percent } = props.limit;
  return (
    <div
      className="rumo-task-meter"
      role="meter"
      aria-label="Context used"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      aria-valuetext={`${percent}% used`}
    >
      <div
        className="rumo-task-meter-fill"
        data-full={percent >= AUTO_COMPACT_PERCENT ? '' : undefined}
        style={{ width: `${percent}%` }}
      />
      <div
        className="rumo-task-meter-mark"
        aria-hidden="true"
        style={{ left: `${AUTO_COMPACT_PERCENT}%` }}
      />
    </div>
  );
}

export function ContextBar(props: { readonly usage: ContextUsage }): ReactNode {
  const { usage } = props;
  const { limit } = usage;
  return (
    <div className="rumo-task-context">
      {limit === null ? null : <ContextMeter limit={limit} />}
      <p className="rumo-task-context-text" title={`${tokensText(usage.used)} tokens`}>
        <span>{contextSummary(usage)}</span>
        {limit === null ? null : (
          <span className="rumo-task-context-mark">Auto-compact at {AUTO_COMPACT_PERCENT}%</span>
        )}
      </p>
      {limit !== null && limit.percent >= AUTO_COMPACT_PERCENT ? (
        <p className="rumo-task-context-past">Past the auto-compact point</p>
      ) : null}
    </div>
  );
}
