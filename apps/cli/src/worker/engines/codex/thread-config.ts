import { EFFORTS, MODEL_ALIASES, type CatalogEngine } from '@rumo/contract';

import { shellQuote } from '../../shell-quote.js';
import type { EngineRunInput } from '../engine.js';
import type { SandboxMode } from './protocol/v2/SandboxMode.ts';
import type { SandboxPolicy } from './protocol/v2/SandboxPolicy.ts';
import type { ThreadStartParams } from './protocol/v2/ThreadStartParams.ts';
import type { TurnStartParams } from './protocol/v2/TurnStartParams.ts';

export const WRITING_TOOLS: readonly string[] = ['Edit', 'Write', 'NotebookEdit', 'MultiEdit'];

export const AGENT_TOOLS: readonly string[] = ['Agent', 'Task'];

export const APPROVAL_POLICY = 'never';

export interface CodexSandbox {
  readonly mode: SandboxMode;
  readonly policy: SandboxPolicy;
}

export function codexSandboxFor(
  agent: EngineRunInput['agent'],
  writableRoots: readonly string[],
): CodexSandbox {
  if (agent === undefined) {
    return { mode: 'danger-full-access', policy: { type: 'dangerFullAccess' } };
  }
  if (!agent.definition.tools.some((tool) => WRITING_TOOLS.includes(tool))) {
    return { mode: 'read-only', policy: { type: 'readOnly', networkAccess: true } };
  }
  return {
    mode: 'workspace-write',
    policy: {
      type: 'workspaceWrite',
      writableRoots: [...writableRoots],
      networkAccess: true,
      excludeTmpdirEnvVar: false,
      excludeSlashTmp: false,
    },
  };
}

export type CodexModel = NonNullable<CatalogEngine['models']>[number];

export interface ThreadSettings {
  readonly hookCommand: string;
  readonly encodedRules: string | null;
  readonly writableRoots: readonly string[];
  readonly models?: readonly CodexModel[] | undefined;
}

type ThreadConfig = NonNullable<ThreadStartParams['config']>;

function isClaudeModel(name: string): boolean {
  return MODEL_ALIASES.some((alias) => alias.value === name) || name.startsWith('claude-');
}

function modelFor(input: EngineRunInput): string | null {
  const chosen = input.model ?? input.agent?.definition.model ?? null;
  return chosen === null || isClaudeModel(chosen) ? null : chosen;
}

function requestedEffort(input: EngineRunInput): string | null {
  return input.effort !== null && (EFFORTS as readonly string[]).includes(input.effort)
    ? input.effort
    : null;
}

export function unlistedEffort(
  input: EngineRunInput,
  models: readonly CodexModel[] | undefined,
): { readonly effort: string; readonly model: string } | null {
  const effort = requestedEffort(input);
  if (effort === null || models === undefined) return null;
  const chosen = modelFor(input);
  const found =
    chosen === null
      ? models.find((candidate) => candidate.default === true)
      : models.find((candidate) => candidate.id === chosen);
  if (found === undefined || (found.efforts as readonly string[]).includes(effort)) return null;
  return { effort, model: found.id };
}

function effortFor(input: EngineRunInput, settings: ThreadSettings): string | null {
  return unlistedEffort(input, settings.models) === null ? requestedEffort(input) : null;
}

function toolOff(agent: NonNullable<EngineRunInput['agent']>, names: readonly string[]): boolean {
  const { tools, disallowedTools } = agent.definition;
  const denied = (disallowedTools ?? []).some((rule) =>
    names.some((name) => rule === name || rule.startsWith(`${name}(`)),
  );
  return !tools.some((tool) => names.includes(tool)) || denied;
}

function developerInstructions(input: EngineRunInput): string {
  const prompt = input.agent?.definition.prompt;
  return [prompt, input.rules].filter((part) => part !== undefined && part !== '').join('\n\n');
}

function threadConfig(input: EngineRunInput, settings: ThreadSettings): ThreadConfig {
  const { hookCommand, encodedRules } = settings;
  const preToolUse =
    encodedRules === null
      ? { type: 'command', command: hookCommand }
      : {
          type: 'command',
          command: `${hookCommand} ${shellQuote(encodedRules)}`,
          onFailure: 'block',
        };
  const { agent } = input;
  return {
    bypass_hook_trust: true,
    hooks: {
      PreToolUse: [{ matcher: '.*', hooks: [preToolUse] }],
      Stop: [{ hooks: [{ type: 'command', command: hookCommand }] }],
    },
    project_doc_fallback_filenames: ['CLAUDE.md'],
    'features.hooks': true,
    ...(agent !== undefined && toolOff(agent, ['WebSearch']) ? { web_search: 'disabled' } : {}),
    ...(agent !== undefined && toolOff(agent, AGENT_TOOLS) ? { 'agents.enabled': false } : {}),
  };
}

export type ThreadParameters = Pick<
  ThreadStartParams,
  'cwd' | 'developerInstructions' | 'model' | 'approvalPolicy' | 'sandbox' | 'config'
>;

export function threadParameters(
  input: EngineRunInput,
  settings: ThreadSettings,
): ThreadParameters {
  const model = modelFor(input);
  return {
    cwd: input.cwd,
    developerInstructions: developerInstructions(input),
    ...(model === null ? {} : { model }),
    approvalPolicy: APPROVAL_POLICY,
    sandbox: codexSandboxFor(input.agent, settings.writableRoots).mode,
    config: threadConfig(input, settings),
  };
}

export function turnParameters(
  input: EngineRunInput,
  settings: ThreadSettings,
): Omit<TurnStartParams, 'threadId' | 'input'> {
  const model = modelFor(input);
  const effort = effortFor(input, settings);
  return {
    cwd: input.cwd,
    approvalPolicy: APPROVAL_POLICY,
    sandboxPolicy: codexSandboxFor(input.agent, settings.writableRoots).policy,
    ...(model === null ? {} : { model }),
    ...(effort === null ? {} : { effort }),
  };
}
