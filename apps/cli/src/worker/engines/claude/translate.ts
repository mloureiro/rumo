import { isRecord } from '../../../domain/values.js';
import { USAGE_WINDOWS, type UsageWindow } from '../../../dispatch/usage.js';
import { EXTENDED_SUFFIX, isWindow } from '../../context-window.js';
import type { RateLimitReading, WindowReading } from '../../rate-limit.js';
import {
  MAX_DATA_TEXT_BYTES,
  MAX_OUTPUT_CHARS,
  truncateUtf8,
  type ContextReading,
  type Draft,
} from '../../stream.js';
import type { EngineEvent } from '../engine.js';

export interface StreamLine {
  readonly type?: string;
  readonly subtype?: string;
  readonly session_id?: string;
  readonly is_error?: boolean;
  readonly result?: string;
  readonly parent_tool_use_id?: string | null;
  readonly rate_limit_info?: unknown;
  readonly modelUsage?: unknown;
  readonly model?: string;
  readonly uuid?: string;
  readonly isReplay?: boolean;
  readonly message?: {
    readonly model?: string;
    readonly content?: unknown;
    readonly usage?: unknown;
  };
}

const EVENT_NAMES: Record<UsageWindow, string> = { fiveHour: 'five_hour', sevenDay: 'seven_day' };

export function parseLine(line: string): StreamLine | null {
  try {
    const parsed: unknown = JSON.parse(line);
    return isRecord(parsed) ? (parsed as StreamLine) : null;
  } catch {
    return null;
  }
}

function parentOf(event: StreamLine): string | null {
  return typeof event.parent_tool_use_id === 'string' && event.parent_tool_use_id !== ''
    ? event.parent_tool_use_id
    : null;
}

function blocks(event: StreamLine): Record<string, unknown>[] {
  const content = event.message?.content;
  return Array.isArray(content) ? content.filter(isRecord) : [];
}

function outputText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return content === undefined ? '' : JSON.stringify(content);
  return content
    .map((part) => (isRecord(part) && typeof part.text === 'string' ? part.text : ''))
    .join('\n');
}

function toolInput(input: unknown): unknown {
  const serial = JSON.stringify(input ?? null);
  return Buffer.byteLength(serial, 'utf8') <= MAX_DATA_TEXT_BYTES
    ? (input ?? null)
    : { truncated: truncateUtf8(serial, MAX_DATA_TEXT_BYTES) };
}

export function condense(event: StreamLine): Draft[] {
  const parent = parentOf(event);
  if (event.type === 'assistant') {
    return blocks(event).flatMap((block): Draft[] => {
      if (block.type === 'text' && typeof block.text === 'string') {
        return [
          { kind: 'text', parent, data: { text: truncateUtf8(block.text, MAX_DATA_TEXT_BYTES) } },
        ];
      }
      if (block.type === 'thinking' && typeof block.thinking === 'string') {
        return [
          {
            kind: 'thinking',
            parent,
            data: { text: truncateUtf8(block.thinking, MAX_DATA_TEXT_BYTES) },
          },
        ];
      }
      if (block.type === 'tool_use' && typeof block.id === 'string') {
        return [
          {
            kind: 'tool_use',
            parent,
            data: {
              id: block.id,
              name: typeof block.name === 'string' ? block.name : 'tool',
              input: toolInput(block.input),
            },
          },
        ];
      }
      return [];
    });
  }
  if (event.type === 'user') {
    return blocks(event).flatMap((block): Draft[] => {
      if (block.type !== 'tool_result' || typeof block.tool_use_id !== 'string') return [];
      const output = outputText(block.content);
      return [
        {
          kind: 'tool_result',
          parent,
          data: {
            toolUseId: block.tool_use_id,
            isError: block.is_error === true,
            size: output.length,
          },
          output: output.slice(0, MAX_OUTPUT_CHARS),
        },
      ];
    });
  }
  if (event.type === 'result') {
    return [
      {
        kind: 'result',
        parent: null,
        data: {
          text: truncateUtf8(String(event.result ?? ''), MAX_DATA_TEXT_BYTES),
          isError: event.is_error === true,
          subtype: event.subtype ?? null,
        },
      },
    ];
  }
  return [];
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

export function mainContext(event: StreamLine): ContextReading | null {
  if (event.type !== 'assistant' || parentOf(event) !== null) return null;
  const usage = event.message?.usage;
  if (!isRecord(usage)) return null;
  const used =
    count(usage.input_tokens) +
    count(usage.cache_creation_input_tokens) +
    count(usage.cache_read_input_tokens);
  if (used === 0) return null;
  const model = event.message?.model;
  return { used, model: typeof model === 'string' ? model : null };
}

export function runModel(initModel: string | null, messageModel: string | null): string | null {
  if (messageModel === null) return initModel;
  const extended =
    initModel !== null &&
    EXTENDED_SUFFIX.test(initModel) &&
    initModel.replace(EXTENDED_SUFFIX, '') === messageModel;
  return extended ? initModel : messageModel;
}

export function reportedWindows(event: StreamLine): ReadonlyMap<string, number> {
  const reported = new Map<string, number>();
  if (event.type !== 'result' || !isRecord(event.modelUsage)) return reported;
  for (const [model, usage] of Object.entries(event.modelUsage)) {
    if (isRecord(usage) && isWindow(usage.contextWindow)) reported.set(model, usage.contextWindow);
  }
  return reported;
}

function windowReading(utilization: unknown, resetsAt: unknown): WindowReading | undefined {
  if (typeof utilization !== 'number' || !Number.isFinite(utilization) || utilization < 0) {
    return undefined;
  }
  if (typeof resetsAt !== 'number' || !Number.isFinite(resetsAt) || resetsAt <= 0) {
    return undefined;
  }
  const date = new Date(resetsAt * 1000);
  return Number.isNaN(date.getTime()) ? undefined : { utilization, resetsAt: date };
}

export function rateLimitIn(event: StreamLine): RateLimitReading | undefined {
  if (event.type !== 'rate_limit_event') return undefined;
  const info = event.rate_limit_info;
  if (!isRecord(info)) return undefined;
  const reading: { -readonly [K in UsageWindow]?: WindowReading } = {};
  const windows = info.unifiedWindows;
  if (isRecord(windows)) {
    for (const window of USAGE_WINDOWS) {
      const entry = windows[EVENT_NAMES[window]];
      const found = isRecord(entry) ? windowReading(entry.utilization, entry.resetsAt) : undefined;
      if (found !== undefined) reading[window] = found;
    }
  } else {
    const window = USAGE_WINDOWS.find((name) => EVENT_NAMES[name] === info.rateLimitType);
    const utilization =
      info.utilization === undefined && info.status === 'rejected' ? 1 : info.utilization;
    const found = window === undefined ? undefined : windowReading(utilization, info.resetsAt);
    if (window !== undefined && found !== undefined) reading[window] = found;
  }
  return Object.keys(reading).length === 0 ? undefined : reading;
}

export function createClaudeTranslator(): (line: string) => EngineEvent[] {
  let initModel: string | null = null;
  let contextModel: string | null = null;
  return (line) => {
    const event = parseLine(line);
    if (event === null) return [];
    const events: EngineEvent[] = [];
    if (event.type === 'result') {
      events.push({
        kind: 'windows',
        windows: reportedWindows(event),
        model: contextModel ?? initModel,
      });
    }
    if (event.type === 'user' && event.isReplay === true && event.uuid !== undefined) {
      events.push({ kind: 'taken', id: event.uuid });
    }
    if (event.type === 'system' && event.subtype === 'init') {
      if (typeof event.model === 'string') initModel = event.model;
      if (event.session_id !== undefined) {
        events.push({ kind: 'session', id: event.session_id });
      }
    }
    const usage = rateLimitIn(event);
    if (usage !== undefined) events.push({ kind: 'usage', reading: usage });
    const context = mainContext(event);
    if (context !== null) {
      contextModel = runModel(initModel, context.model);
      events.push({ kind: 'context', reading: { ...context, model: contextModel } });
    }
    const drafts = condense(event);
    if (drafts.length > 0) events.push({ kind: 'drafts', drafts });
    if (event.type === 'result') {
      events.push({
        kind: 'turn-ended',
        text: typeof event.result === 'string' ? event.result : '',
        isError: event.is_error === true,
      });
    }
    return events;
  };
}
