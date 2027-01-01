import type { AgentDefinition } from '../../../agents/definition.js';
import { isRecord, isStringList } from '../../../domain/values.js';
import { agentRules } from '../claude/invocation.js';
import { AGENT_TOOLS, WRITING_TOOLS } from './thread-config.js';

export interface ToolRules {
  readonly agent: string;
  readonly tools: readonly string[];
  readonly mcpServers: readonly string[];
  readonly disallowed: readonly string[];
}

const SHELL_TOOLS: readonly string[] = ['Bash', 'Read', 'Grep', 'Glob'];
const PATCH_TOOL = 'apply_patch';
const SPAWN_TOOL = 'spawn_agent';
const MCP_PREFIX = 'mcp__';
const SEGMENT_SEPARATORS = /;|&&?|\|\|?|\n|\(|\)|`/;
const LEADING_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|\S*)\s+/;
const LEADING_REDIRECTION = /^\d*(?:&>>?|>>?|<<?|>&|<&)\s*\S+\s+/;
const LEADING_WORD = /^(\S+)\s+/;
const KEYWORDS: readonly string[] = [
  '!',
  '{',
  'if',
  'then',
  'else',
  'elif',
  'while',
  'until',
  'do',
];
const WRAPPERS: readonly string[] = [
  'builtin',
  'command',
  'env',
  'exec',
  'nice',
  'nohup',
  'sudo',
  'time',
  'timeout',
  'xargs',
];
const WRAPPER_OPTION = /^(?:-\S*|\d+[smhd]?)$/;
const PROGRAM_PATH = /^\\?(?:\S*\/)?/;
const RULE = /^([^(]+)\((.*)\)$/s;

export function toolRulesOf(
  agent: { readonly name: string; readonly definition: AgentDefinition },
  home: string,
): ToolRules {
  const { denied } = agentRules(agent, home);
  return {
    agent: agent.name,
    tools: agent.definition.tools,
    mcpServers: agent.definition.mcpServers ?? [],
    disallowed: denied,
  };
}

export function encodeToolRules(rules: ToolRules): string {
  return Buffer.from(JSON.stringify(rules), 'utf8').toString('base64url');
}

export function decodeToolRules(encoded: string): ToolRules {
  const parsed: unknown = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  if (
    !isRecord(parsed) ||
    typeof parsed.agent !== 'string' ||
    !isStringList(parsed.tools) ||
    !isStringList(parsed.mcpServers) ||
    !isStringList(parsed.disallowed)
  ) {
    throw new Error('the tool rules are not valid');
  }
  return {
    agent: parsed.agent,
    tools: parsed.tools,
    mcpServers: parsed.mcpServers,
    disallowed: parsed.disallowed,
  };
}

function globSource(pattern: string): string {
  return pattern
    .split('*')
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
}

function leadingPrefix(
  rest: string,
  wrapped: boolean,
): { length: number; wrapped: boolean } | null {
  const assignment = LEADING_ASSIGNMENT.exec(rest);
  if (assignment !== null) return { length: assignment[0].length, wrapped };
  const redirection = LEADING_REDIRECTION.exec(rest);
  if (redirection !== null) return { length: redirection[0].length, wrapped };
  const word = LEADING_WORD.exec(rest);
  const name = word?.[1];
  if (word !== null && name !== undefined && WRAPPERS.includes(name)) {
    return { length: word[0].length, wrapped: true };
  }
  if (
    word !== null &&
    name !== undefined &&
    (KEYWORDS.includes(name) || (wrapped && WRAPPER_OPTION.test(name)))
  ) {
    return { length: word[0].length, wrapped };
  }
  return null;
}

function commandForms(segment: string): string[] {
  const forms: string[] = [];
  let rest = segment.trim();
  let wrapped = false;
  for (;;) {
    forms.push(rest, rest.replace(PROGRAM_PATH, ''));
    const prefix = leadingPrefix(rest, wrapped);
    if (prefix === null) return forms;
    rest = rest.slice(prefix.length);
    wrapped = prefix.wrapped;
  }
}

function segmentsOf(command: string): string[] {
  return [...new Set(command.split(SEGMENT_SEPARATORS).flatMap(commandForms))];
}

function matchesCommand(specifier: string, segment: string): boolean {
  if (specifier.endsWith(':*')) {
    return new RegExp(`^${globSource(specifier.slice(0, -2))}(?:\\s.*)?$`, 's').test(segment);
  }
  return new RegExp(`^${globSource(specifier)}$`, 's').test(segment);
}

function commandOf(toolInput: unknown): string | null {
  if (!isRecord(toolInput)) return null;
  const { command } = toolInput;
  if (typeof command === 'string') return command;
  return isStringList(command) ? command.join(' ') : null;
}

function isShell(toolName: string): boolean {
  return toolName === 'Bash';
}

function isPatch(toolName: string): boolean {
  return toolName === PATCH_TOOL || WRITING_TOOLS.includes(toolName);
}

function mcpServerOf(toolName: string): string {
  return toolName.slice(MCP_PREFIX.length).split('__')[0] ?? '';
}

function namesTool(rule: string, toolName: string): boolean {
  if (toolName.startsWith(MCP_PREFIX)) {
    return new RegExp(`^${globSource(rule)}$`).test(toolName) || toolName.startsWith(`${rule}__`);
  }
  if (isPatch(toolName)) return isPatch(rule);
  if (toolName === SPAWN_TOOL) return rule === SPAWN_TOOL || AGENT_TOOLS.includes(rule);
  return rule === toolName;
}

function matchedRule(
  rules: ToolRules,
  toolName: string,
  segments: readonly string[],
): string | null {
  for (const rule of rules.disallowed) {
    const parts = RULE.exec(rule);
    if (parts === null) {
      if (namesTool(rule, toolName)) return rule;
      continue;
    }
    const [, name = '', specifier = ''] = parts;
    if (isShell(toolName) && name === 'Bash') {
      if (segments.some((segment) => matchesCommand(specifier, segment))) return rule;
    }
  }
  return null;
}

function refusal(rules: ToolRules, why: string): string {
  return `refused by agent ${rules.agent}: ${why}`;
}

function capabilityRefusal(rules: ToolRules, toolName: string): string | null {
  if (isShell(toolName) && !rules.tools.some((tool) => SHELL_TOOLS.includes(tool))) {
    return refusal(rules, 'its tools list none that can run a shell command');
  }
  if (isPatch(toolName) && !rules.tools.some((tool) => WRITING_TOOLS.includes(tool))) {
    return refusal(rules, 'its tools list none that can change a file');
  }
  if (toolName === SPAWN_TOOL && !rules.tools.some((tool) => AGENT_TOOLS.includes(tool))) {
    return refusal(rules, 'its tools list none that can start an agent');
  }
  if (toolName.startsWith(MCP_PREFIX)) {
    const server = mcpServerOf(toolName);
    const named =
      rules.mcpServers.includes(server) ||
      rules.tools.some((tool) => tool === toolName || tool === `${MCP_PREFIX}${server}`);
    if (!named) return refusal(rules, `its tools do not name ${toolName}`);
  }
  return null;
}

export function decideToolCall(
  rules: ToolRules,
  toolName: string,
  toolInput: unknown,
): string | null {
  const incapable = capabilityRefusal(rules, toolName);
  if (incapable !== null) return incapable;
  const command = isShell(toolName) ? commandOf(toolInput) : '';
  if (command === null) return refusal(rules, 'the command of the call could not be read');
  const rule = matchedRule(rules, toolName, segmentsOf(command));
  return rule === null ? null : `refused by agent ${rules.agent}'s rule ${rule}`;
}
