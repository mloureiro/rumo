import type { ChildProcess } from 'node:child_process';

import type { AgentDefinition } from '../../agents/definition.js';
import type { StoredUsage } from '../../dispatch/usage.js';
import type { Runtime } from '../../runtime.js';
import type { RunPlan } from '../plan.js';
import type { RateLimitReading } from '../rate-limit.js';
import type { ContextReading, Draft } from '../stream.js';

export type ProcessStarter = (
  args: readonly string[],
  options: { cwd: string; env: Record<string, string | undefined> },
) => ChildProcess;

export interface EngineHost {
  readonly rt: Pick<Runtime, 'env' | 'homedir' | 'exec'>;
  readonly configDir: string;
  readonly stateDir: string;
  readonly start?: ProcessStarter | undefined;
}

export interface EngineFamily {
  readonly id: string;
  select(option: string | null, host: EngineHost): Engine;
}

export interface EngineLabels {
  readonly name: string;
  readonly program: string;
  readonly session: string;
}

export interface UsageStore {
  read(): StoredUsage;
  record(reading: RateLimitReading, seenAt: Date): void;
}

export interface FailureReasonInput {
  readonly machine: string;
  readonly result: { readonly text: string } | null;
  readonly exitCode: number | null;
}

export interface Engine {
  readonly value: string;
  readonly labels: EngineLabels;
  readonly usage: UsageStore | null;
  probe(): Promise<EngineProbe>;
  newSessionId(): string | null;
  prepare(input: EngineRunInput): PreparedRun;
  failureReason(input: FailureReasonInput): string;
  attachCommand(sessionId: string, options: AttachOptions): AttachCommand;
  skillRoots(): SkillRoots;
}

export interface EngineProbe {
  readonly installed: boolean;
  readonly version: string | null;
}

export interface AttachOptions {
  readonly fork: boolean;
  readonly desktop: boolean;
}

export type AttachCommand =
  { readonly program: string; readonly args: readonly string[] } | { readonly refused: string };

export interface SkillRoots {
  readonly user: string;
  readonly project: (directory: string) => string;
}

export interface EngineRunInput {
  readonly plan: Exclude<RunPlan, { kind: 'blocked' }>;
  readonly task: string;
  readonly runDir: string;
  readonly cwd: string;
  readonly env: Record<string, string | undefined>;
  readonly model: string | null;
  readonly effort: string | null;
  readonly rules: string;
  readonly hookCommand: string;
  readonly home: string;
  readonly agent?: { readonly name: string; readonly definition: AgentDefinition } | undefined;
}

export interface PreparedRun {
  start(onEvent: (event: EngineEvent) => void): EngineRun;
  cleanup(): void;
}

export interface EngineRun {
  readonly channel: AgentChannel;
  readonly processGroup: number | undefined;
  readonly exited: Promise<{ readonly code: number | null; readonly spawnError: Error | null }>;
  readonly drained: Promise<void>;
}

export interface AgentChannel {
  readonly open: boolean;
  send(text: string, id?: string): boolean;
  closeInput(): void;
  stop(killAfterMs?: number): void;
  killGroup(): void;
}

export type EngineEvent =
  | { readonly kind: 'output'; readonly line: string }
  | { readonly kind: 'diagnostic'; readonly line: string }
  | { readonly kind: 'session'; readonly id: string }
  | { readonly kind: 'taken'; readonly id: string }
  | { readonly kind: 'context'; readonly reading: ContextReading }
  | {
      readonly kind: 'windows';
      readonly windows: ReadonlyMap<string, number>;
      readonly model: string | null;
    }
  | { readonly kind: 'usage'; readonly reading: RateLimitReading }
  | { readonly kind: 'drafts'; readonly drafts: readonly Draft[] }
  | { readonly kind: 'turn-ended'; readonly text: string; readonly isError: boolean };
