import { EFFORTS, MODEL_ALIASES } from '@rumo/contract';

import { shellQuote } from '../../shell-quote.js';
import type { EngineRunInput } from '../engine.js';
import type { SandboxMode } from './protocol/v2/SandboxMode.ts';
import type { SandboxPolicy } from './protocol/v2/SandboxPolicy.ts';
import type { ThreadStartParams } from './protocol/v2/ThreadStartParams.ts';
import type { TurnStartParams } from './protocol/v2/TurnStartParams.ts';

export const WRITING_TOOLS: readonly string[] = ['Edit', 'Write', 'NotebookEdit', 'MultiEdit'];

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

export interface ThreadSettings {
  readonly hookCommand: string;
  readonly rulesFile: string | null;
  readonly writableRoots: readonly string[];
}

type ThreadConfig = NonNullable<ThreadStartParams['config']>;

function isClaudeModel(name: string): boolean {
  return MODEL_ALIASES.some((alias) => alias.value === name) || name.startsWith('claude-');
}

function modelFor(input: EngineRunInput): string | null {
  const chosen = input.model ?? input.agent?.definition.model ?? null;
  return chosen === null || isClaudeModel(chosen) ? null : chosen;
}

function effortFor(input: EngineRunInput): string | null {
  return input.effort !== null && (EFFORTS as readonly string[]).includes(input.effort)
    ? input.effort
    : null;
}

function webSearchOff(agent: NonNullable<EngineRunInput['agent']>): boolean {
  const { tools, disallowedTools } = agent.definition;
  const named = (disallowedTools ?? []).some(
    (rule) => rule === 'WebSearch' || rule.startsWith('WebSearch('),
  );
  return !tools.includes('WebSearch') || named;
}

function developerInstructions(input: EngineRunInput): string {
  const prompt = input.agent?.definition.prompt;
  return [prompt, input.rules].filter((part) => part !== undefined && part !== '').join('\n\n');
}

function threadConfig(input: EngineRunInput, settings: ThreadSettings): ThreadConfig {
  const { hookCommand, rulesFile } = settings;
  const enforcing = rulesFile === null ? hookCommand : `${hookCommand} ${shellQuote(rulesFile)}`;
  return {
    bypass_hook_trust: true,
    hooks: {
      PreToolUse: [{ matcher: '.*', hooks: [{ type: 'command', command: enforcing }] }],
      Stop: [{ hooks: [{ type: 'command', command: hookCommand }] }],
    },
    project_doc_fallback_filenames: ['CLAUDE.md'],
    ...(input.agent !== undefined && webSearchOff(input.agent) ? { web_search: 'disabled' } : {}),
  };
}

export function threadParameters(
  input: EngineRunInput,
  settings: ThreadSettings,
): ThreadStartParams {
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
  const effort = effortFor(input);
  return {
    cwd: input.cwd,
    approvalPolicy: APPROVAL_POLICY,
    sandboxPolicy: codexSandboxFor(input.agent, settings.writableRoots).policy,
    ...(model === null ? {} : { model }),
    ...(effort === null ? {} : { effort }),
  };
}
