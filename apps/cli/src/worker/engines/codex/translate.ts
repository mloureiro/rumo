import { isRecord } from '../../../domain/values.js';
import type { UsageWindow } from '../../../dispatch/usage.js';
import { isWindow } from '../../context-window.js';
import type { RateLimitReading, WindowReading } from '../../rate-limit.js';
import { MAX_DATA_TEXT_BYTES, MAX_OUTPUT_CHARS, truncateUtf8, type Draft } from '../../stream.js';
import type { EngineEvent } from '../engine.js';
import type { ServerNotification } from './protocol/ServerNotification.ts';
import type { ThreadItem } from './protocol/v2/ThreadItem.ts';
import type { RateLimitSnapshot } from './protocol/v2/RateLimitSnapshot.ts';
import type { ThreadTokenUsage } from './protocol/v2/ThreadTokenUsage.ts';
import type { Turn } from './protocol/v2/Turn.ts';
import type { TurnError } from './protocol/v2/TurnError.ts';

const ID_CHARS = /[^A-Za-z0-9_-]/g;
const MAX_ID_CHARS = 256;

export function toolUseId(itemId: string): string {
  return itemId.replace(ID_CHARS, '_').slice(0, MAX_ID_CHARS);
}

function text(value: string): string {
  return truncateUtf8(value, MAX_DATA_TEXT_BYTES);
}

function draft(kind: Draft['kind'], data: Record<string, unknown>, output?: string): EngineEvent {
  return {
    kind: 'drafts',
    drafts: [{ kind, parent: null, data, ...(output === undefined ? {} : { output }) }],
  };
}

function errorKind(info: TurnError['codexErrorInfo']): string | null {
  if (info === null) return null;
  if (typeof info === 'string') return info;
  return Object.keys(info)[0] ?? null;
}

export function failedTurnText(error: TurnError | null): string {
  const message = error?.message ?? 'the turn failed';
  const kind = error === null ? null : errorKind(error.codexErrorInfo);
  return kind === null ? message : `${kind}: ${message}`;
}

function mcpText(item: Extract<ThreadItem, { type: 'mcpToolCall' }>): string {
  if (item.error !== null) return item.error.message;
  const content = item.result?.content ?? [];
  return content
    .map((part) => (isRecord(part) && typeof part.text === 'string' ? part.text : ''))
    .filter((part) => part !== '')
    .join('\n');
}

function started(item: ThreadItem): EngineEvent[] {
  const id = toolUseId(item.id);
  if (item.type === 'commandExecution') {
    return [
      draft('tool_use', {
        id,
        name: 'Bash',
        input: { command: text(item.command), cwd: item.cwd },
      }),
    ];
  }
  if (item.type === 'fileChange') {
    const changes = item.changes.map((change) => ({ path: change.path, kind: change.kind.type }));
    return [draft('tool_use', { id, name: 'Edit', input: { changes } })];
  }
  if (item.type === 'mcpToolCall') {
    return [
      draft('tool_use', { id, name: `mcp__${item.server}__${item.tool}`, input: item.arguments }),
    ];
  }
  return [];
}

function completed(item: ThreadItem, remember: (message: string) => void): EngineEvent[] {
  const id = toolUseId(item.id);
  if (item.type === 'commandExecution') {
    const output = item.aggregatedOutput ?? (item.status === 'declined' ? 'declined' : '');
    return [
      draft(
        'tool_result',
        {
          toolUseId: id,
          isError: item.status !== 'completed' || item.exitCode !== 0,
          size: output.length,
        },
        output.slice(0, MAX_OUTPUT_CHARS),
      ),
    ];
  }
  if (item.type === 'fileChange') {
    const output = item.changes.map((change) => `${change.kind.type} ${change.path}`).join('\n');
    return [
      draft(
        'tool_result',
        { toolUseId: id, isError: item.status !== 'completed', size: output.length },
        output.slice(0, MAX_OUTPUT_CHARS),
      ),
    ];
  }
  if (item.type === 'mcpToolCall') {
    const output = mcpText(item);
    return [
      draft(
        'tool_result',
        {
          toolUseId: id,
          isError: item.status === 'failed' || item.error !== null,
          size: output.length,
        },
        output.slice(0, MAX_OUTPUT_CHARS),
      ),
    ];
  }
  if (item.type === 'agentMessage') {
    remember(item.text);
    return [draft('text', { text: text(item.text) })];
  }
  if (item.type === 'reasoning') {
    const body = (item.summary.length > 0 ? item.summary : item.content).join('\n');
    return body.trim() === '' ? [] : [draft('thinking', { text: text(body) })];
  }
  return [];
}

function turnEnded(turn: Turn, lastMessage: string): EngineEvent[] {
  const isError = turn.status !== 'completed';
  const reply =
    turn.status === 'completed'
      ? lastMessage
      : turn.status === 'failed'
        ? failedTurnText(turn.error)
        : (turn.error?.message ?? 'interrupted');
  return [
    draft('result', { text: text(reply), isError, subtype: turn.status }),
    { kind: 'turn-ended', text: reply, isError },
  ];
}

const RATE_WINDOW_MINUTES: Readonly<Record<number, UsageWindow>> = {
  300: 'fiveHour',
  10080: 'sevenDay',
};

function rateLimitReading(snapshot: RateLimitSnapshot): RateLimitReading | undefined {
  const reading: { -readonly [K in UsageWindow]?: WindowReading } = {};
  for (const found of [snapshot.primary, snapshot.secondary]) {
    if (found === null || found.windowDurationMins === null || found.resetsAt === null) continue;
    const window = RATE_WINDOW_MINUTES[found.windowDurationMins];
    if (window === undefined || !Number.isFinite(found.usedPercent) || found.usedPercent < 0) {
      continue;
    }
    const resetsAt = new Date(found.resetsAt * 1000);
    if (Number.isNaN(resetsAt.getTime())) continue;
    reading[window] = { utilization: found.usedPercent / 100, resetsAt };
  }
  return Object.keys(reading).length === 0 ? undefined : reading;
}

function tokenEvents(usage: ThreadTokenUsage, model: string | null): EngineEvent[] {
  const events: EngineEvent[] = [];
  if (usage.modelContextWindow !== null && model !== null && isWindow(usage.modelContextWindow)) {
    events.push({
      kind: 'windows',
      windows: new Map([[model, usage.modelContextWindow]]),
      model,
    });
  }
  const used = usage.last.inputTokens + usage.last.outputTokens;
  if (used > 0) events.push({ kind: 'context', reading: { used, model } });
  return events;
}

export function createCodexTranslator(
  threadModel: () => string | null = () => null,
): (notification: ServerNotification) => EngineEvent[] {
  let lastMessage = '';
  return (notification) => {
    switch (notification.method) {
      case 'thread/tokenUsage/updated':
        return tokenEvents(notification.params.tokenUsage, threadModel());
      case 'account/rateLimits/updated': {
        const reading = rateLimitReading(notification.params.rateLimits);
        return reading === undefined ? [] : [{ kind: 'usage', reading }];
      }
      case 'item/started':
        return started(notification.params.item);
      case 'item/completed':
        return completed(notification.params.item, (message) => {
          lastMessage = message;
        });
      case 'turn/completed': {
        try {
          return turnEnded(notification.params.turn, lastMessage);
        } finally {
          lastMessage = '';
        }
      }
      case 'error':
        return [{ kind: 'diagnostic', line: notification.params.error.message }];
      default:
        return [];
    }
  };
}
