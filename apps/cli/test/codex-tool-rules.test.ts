import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { buildContext } from '../src/commands/context.ts';
import { createCodexEngine } from '../src/worker/engines/codex/engine.ts';
import type { EngineRunInput } from '../src/worker/engines/engine.ts';
import {
  decideToolCall,
  encodeToolRules,
  toolRulesOf,
  type ToolRules,
} from '../src/worker/engines/codex/tool-rules.ts';
import { runHook } from '../src/worker/hook.ts';
import { tmpDir } from './support/files.ts';
import { useRig } from './support/harness.ts';

const TASK = 'taskAAAA';

const rules = (overrides: Partial<ToolRules> = {}): ToolRules => ({
  agent: 'coder',
  tools: ['Bash', 'Edit'],
  mcpServers: [],
  disallowed: [],
  ...overrides,
});

const shell = (rule: string, command: string): string | null =>
  decideToolCall(rules({ disallowed: [rule] }), 'Bash', { command });

describe('the tool rules of a Codex agent', () => {
  it.each([
    ['a plain call', 'rm -rf x', true],
    ['after a conjunction', 'ls && rm x', true],
    ['after an assignment', 'X=1 rm x', true],
    ['after a quoted assignment', 'X="a b" rm x', true],
    ['inside a command substitution', 'echo $(rm x)', true],
    ['inside backticks', 'echo `rm x`', true],
    ['after a pipe', 'cat a | rm x', true],
    ['on a later line', 'ls\nrm x', true],
    ['inside a subshell', '( rm x )', true],
    ['inside a group', '{ rm x; }', true],
    ['in the body of a loop', 'for f in *.log; do rm "$f"; done', true],
    ['in a branch of a condition', 'if true; then rm x; fi', true],
    ['after a negation', '! rm x', true],
    ['behind a wrapper', 'command rm x', true],
    ['behind a wrapper with options and an assignment', 'env -i A=1 nice -n 5 rm x', true],
    ['fed by xargs', 'find . -name "*.tmp" | xargs -0 rm -f', true],
    ['named by its path', '/bin/rm x', true],
    ['escaped with a backslash', '\\rm x', true],
    ['followed by a tab', 'rm\t-rf x', true],
    ['after a redirection', '2>/dev/null rm x', true],
    ['after a spaced redirection', '> out.txt rm x', true],
    ['a command that only starts with the same letters', 'rmdir x', false],
    ['a command that mentions the word as an argument', 'git rm-free status', false],
    ['an unrelated command', 'ls -la', false],
  ])('[cli-187] Bash(rm:*) on %s', (_, command, refused) => {
    const reason = shell('Bash(rm:*)', command);
    expect(reason !== null).toBe(refused);
    if (refused) expect(reason).toBe("refused by agent coder's rule Bash(rm:*)");
  });

  it('[cli-187] an exact rule refuses only that command, and a star inside the specifier is any run of characters', () => {
    expect(shell('Bash(git push)', 'git push')).not.toBeNull();
    expect(shell('Bash(git push)', 'git push origin main')).toBeNull();
    expect(shell('Bash(git push*)', 'git push origin main')).not.toBeNull();
    expect(shell('Bash(git * --force)', 'git push origin --force')).not.toBeNull();
    expect(shell('Bash(git * --force)', 'git push origin')).toBeNull();
  });

  it('[cli-187] a rule on a wrapper or a path still matches the command as written', () => {
    expect(shell('Bash(sudo:*)', 'sudo rm x')).not.toBeNull();
    expect(shell('Bash(/opt/tools/deploy:*)', '/opt/tools/deploy prod')).not.toBeNull();
    expect(shell('Bash(deploy:*)', '/opt/tools/deploy prod')).not.toBeNull();
  });

  it('[cli-187] a bare rule names a whole tool, and a rule with a specifier never reaches a call that is not a shell', () => {
    expect(shell('Bash', 'ls')).toBe("refused by agent coder's rule Bash");
    expect(
      decideToolCall(rules({ disallowed: ['Edit'] }), 'apply_patch', { command: 'patch' }),
    ).toBe("refused by agent coder's rule Edit");
    expect(
      decideToolCall(rules({ disallowed: ['Edit(src/**)'] }), 'apply_patch', { command: 'patch' }),
    ).toBeNull();
  });

  it('[cli-187] starting a Codex sub-agent needs Task or Agent in the tools, and a bare Task or Agent rule refuses it', () => {
    const spawn = (overrides: Partial<ToolRules>) =>
      decideToolCall(rules(overrides), 'spawn_agent', { message: 'go' });
    expect(spawn({})).toBe('refused by agent coder: its tools list none that can start an agent');
    expect(spawn({ tools: ['Bash', 'Task'] })).toBeNull();
    expect(spawn({ tools: ['Agent'] })).toBeNull();
    expect(spawn({ tools: ['Task'], disallowed: ['Agent'] })).toBe(
      "refused by agent coder's rule Agent",
    );
    expect(spawn({ tools: ['Agent'], disallowed: ['Task'] })).toBe(
      "refused by agent coder's rule Task",
    );
  });

  it('[cli-187] a command given as words is read as one command line', () => {
    expect(
      decideToolCall(rules({ disallowed: ['Bash(rm:*)'] }), 'Bash', {
        command: ['ls', '&&', 'rm'],
      }),
    ).not.toBeNull();
    expect(decideToolCall(rules(), 'Bash', {})).toContain('could not be read');
  });

  it('[cli-187] a shell call is refused when the tools list nothing that reads or runs a shell', () => {
    const writer = rules({ tools: ['Edit'] });
    expect(decideToolCall(writer, 'Bash', { command: 'ls' })).toBe(
      'refused by agent coder: its tools list none that can run a shell command',
    );
    for (const tool of ['Read', 'Grep', 'Glob']) {
      expect(decideToolCall(rules({ tools: [tool] }), 'Bash', { command: 'ls' })).toBeNull();
    }
  });

  it('[cli-187] a patch is refused without a writing tool and allowed with any of them', () => {
    expect(decideToolCall(rules({ tools: ['Bash', 'Read'] }), 'apply_patch', {})).toBe(
      'refused by agent coder: its tools list none that can change a file',
    );
    for (const tool of ['Edit', 'Write', 'NotebookEdit', 'MultiEdit']) {
      for (const name of ['apply_patch', 'Edit', 'Write']) {
        expect(decideToolCall(rules({ tools: [tool] }), name, {})).toBeNull();
      }
    }
  });

  it('[cli-187] an MCP call is refused unless the tools or the servers name it or its server', () => {
    const call = (value: ToolRules) => decideToolCall(value, 'mcp__github__issues', {});
    expect(call(rules())).toBe('refused by agent coder: its tools do not name mcp__github__issues');
    expect(call(rules({ tools: ['mcp__github__issues'] }))).toBeNull();
    expect(call(rules({ tools: ['mcp__github'] }))).toBeNull();
    expect(call(rules({ mcpServers: ['github'] }))).toBeNull();
    expect(call(rules({ mcpServers: ['jira'], tools: ['mcp__jira__issues'] }))).not.toBeNull();
    expect(call(rules({ mcpServers: ['github'], disallowed: ['mcp__github__issues'] }))).toBe(
      "refused by agent coder's rule mcp__github__issues",
    );
    expect(call(rules({ mcpServers: ['github'], disallowed: ['mcp__github'] }))).not.toBeNull();
    expect(call(rules({ mcpServers: ['github'], disallowed: ['mcp__github__*'] }))).not.toBeNull();
  });

  it('[cli-187] the rules written for an agent expand ~/ in a shell rule and refuse a rule that reads as an option', () => {
    const definition = {
      description: 'd',
      tools: ['Bash'],
      mcpServers: ['github'],
      disallowedTools: ['Bash(rm ~/x)', 'Edit'],
    };
    expect(toolRulesOf({ name: 'coder', definition }, '/srv/me')).toEqual({
      agent: 'coder',
      tools: ['Bash'],
      mcpServers: ['github'],
      disallowed: ['Bash(rm /srv/me/x)', 'Edit'],
    });
    expect(() =>
      toolRulesOf({ name: 'coder', definition: { ...definition, disallowedTools: ['--x'] } }, '/h'),
    ).toThrow(/starts with "-"/);
  });
});

describe('the hook of a Codex agent run', () => {
  const rig = useRig();

  async function hookContext(stdin: string, runTask?: string) {
    const made = await rig({
      stdin,
      ...(runTask === undefined ? {} : { env: { RUMO_TASK: runTask } }),
    });
    const ctx = buildContext(made.cli.test.rt, {});
    mkdirSync(ctx.dirs.run, { recursive: true });
    return { ...made, ctx };
  }

  const payload = (toolName: string, command: string, event = 'PreToolUse'): string =>
    JSON.stringify({ hook_event_name: event, tool_name: toolName, tool_input: { command } });

  it('[cli-188] prints the deny answer naming the rule when a call is refused, and nothing for a call that is allowed', async () => {
    const refused = await hookContext(payload('Bash', 'ls && rm x'));
    const file = encodeToolRules(rules({ disallowed: ['Bash(rm:*)'] }));
    await runHook(refused.ctx, [refused.ctx.dirs.run, TASK, file]);
    expect(JSON.parse(refused.cli.stdout())).toEqual({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: "refused by agent coder's rule Bash(rm:*)",
      },
    });
    const allowed = await hookContext(payload('Bash', 'ls'));
    await runHook(allowed.ctx, [
      allowed.ctx.dirs.run,
      TASK,
      encodeToolRules(rules({ disallowed: ['Bash(rm:*)'] })),
    ]);
    expect(allowed.cli.stdout()).toBe('');
  });

  it('[cli-188] decides only for a PreToolUse call', async () => {
    const stop = await hookContext(payload('Bash', 'rm x', 'Stop'));
    const file = encodeToolRules(rules({ disallowed: ['Bash(rm:*)'] }));
    await runHook(stop.ctx, [stop.ctx.dirs.run, TASK, file]);
    expect(stop.cli.stdout()).toBe('');
  });

  it.each([
    ['rules that are not encoded JSON', () => 'not-json'],
    ['rules that are not valid', () => encodeToolRules({} as ToolRules)],
    ['a call for another run', () => encodeToolRules(rules()), 'otherAAA'],
  ])(
    '[cli-188] exits 2 with the reason on stderr for %s, so the call is blocked',
    async (_, make, task?: string) => {
      const { ctx, cli } = await hookContext(payload('Bash', 'ls'), task);
      await expect(runHook(ctx, [ctx.dirs.run, TASK, make()])).rejects.toMatchObject({
        exitCode: 2,
      });
      expect(cli.stderr()).toContain('rumo internal hook: ');
      expect(cli.stdout()).toBe('');
    },
  );

  it('[cli-188] exits 2 for an input that is not a tool call object', async () => {
    const { ctx } = await hookContext('nonsense');
    const file = encodeToolRules(rules());
    await expect(runHook(ctx, [ctx.dirs.run, TASK, file])).rejects.toMatchObject({ exitCode: 2 });
  });

  it('[cli-188] without rules prints nothing and never fails, whatever the call is', async () => {
    const { ctx, cli } = await hookContext(payload('Bash', 'rm x'));
    await runHook(ctx, [ctx.dirs.run, TASK]);
    await runHook(ctx, ['relative', TASK]);
    expect(cli.stdout()).toBe('');
  });
});

describe('the rules of a run', () => {
  const agent = {
    name: 'coder',
    definition: { description: 'd', tools: ['Bash'], disallowedTools: ['Bash(rm:*)'] },
  };

  function prepared(runDir: string, withAgent: boolean) {
    const bin = tmpDir();
    writeFileSync(path.join(bin, 'codex'), '#!/bin/sh\n', { mode: 0o755 });
    const host = {
      rt: { env: {}, homedir: '/srv/me', exec: () => Promise.reject(new Error('no')) },
      configDir: runDir,
      stateDir: runDir,
    };
    const input: EngineRunInput = {
      plan: {
        kind: 'fresh',
        sessionId: null,
        prompt: { text: 'go', noteIds: [], boardNoteIds: [], unreadable: false },
      },
      task: TASK,
      runDir,
      cwd: runDir,
      env: { PATH: bin },
      model: null,
      effort: null,
      rules: '',
      hookCommand: "'rumo' 'internal' 'hook' '/run' 'taskAAAA'",
      home: '/srv/me',
      ...(withAgent ? { agent } : {}),
    };
    return createCodexEngine(host).prepare(input);
  }

  it('[cli-188] an agent run writes no rules file, so no writable root holds what the hook enforces', () => {
    const runDir = path.join(tmpDir(), 'run');
    mkdirSync(runDir);
    prepared(runDir, true).cleanup();
    expect(readdirSync(runDir)).toEqual([]);
  });
});
