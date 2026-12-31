import { describe, expect, it } from 'vitest';

import {
  catalogEngine,
  catalogEngines,
  effectiveEngine,
  engineName,
  MAX_ENGINES,
  runsClaudeCode,
  sameEngine,
} from '../src/index.js';

describe('the engine value', () => {
  it.each([
    ['claude', true],
    ['codex', true],
    ['claude:kimi', true],
    ['claude:1-x', true],
    ['a'.repeat(16), true],
    [`claude:${'a'.repeat(32)}`, true],
    ['Claude', false],
    ['1claude', false],
    ['claude:', false],
    ['', false],
    ['a'.repeat(17), false],
    [`claude:${'a'.repeat(33)}`, false],
    ['claude:a:b', false],
    ['claude:-kimi', false],
    ['claude:Kimi', false],
  ])('[contract-041] %s is accepted: %s', (value, accepted) => {
    expect(engineName.safeParse(value).success).toBe(accepted);
  });

  it('[contract-041] no engine reads as Claude Code, which a profile is not the same engine as', () => {
    expect(effectiveEngine(null)).toBe('claude');
    expect(effectiveEngine(undefined)).toBe('claude');
    expect(effectiveEngine('codex')).toBe('codex');
    expect(sameEngine(null, 'claude')).toBe(true);
    expect(sameEngine(undefined, null)).toBe(true);
    expect(sameEngine('claude', 'claude:kimi')).toBe(false);
    expect(sameEngine('claude:kimi', 'claude:kimi')).toBe(true);
  });

  it('[contract-041] a task runs Claude Code with no engine, claude or a claude profile, and not with codex', () => {
    expect(runsClaudeCode(null)).toBe(true);
    expect(runsClaudeCode('claude')).toBe(true);
    expect(runsClaudeCode('claude:kimi')).toBe(true);
    expect(runsClaudeCode('codex')).toBe(false);
  });
});

describe('the engines of a machine catalog', () => {
  it('[contract-045] an engine lists its version, whether it is supported and its models with their efforts', () => {
    const codex = {
      id: 'codex',
      version: '0.1.0',
      supported: true,
      models: [{ id: 'gpt-5', name: 'GPT-5', efforts: ['low', 'high'], default: true }],
    };
    expect(catalogEngine.safeParse(codex).success).toBe(true);
    expect(catalogEngine.safeParse({ id: 'claude', version: null, supported: false }).success).toBe(
      true,
    );
    expect(
      catalogEngine.safeParse({ id: 'codex', version: '0.0.1', supported: false, problem: 'old' })
        .success,
    ).toBe(true);
  });

  it('[contract-045] an effort outside the five levels, a stray key and a long list are refused', () => {
    const base = { id: 'codex', version: null, supported: true };
    const model = { id: 'gpt-5', name: 'GPT-5', efforts: ['low'] };
    expect(
      catalogEngine.safeParse({ ...base, models: [{ ...model, efforts: ['ultra'] }] }).success,
    ).toBe(false);
    expect(catalogEngine.safeParse({ ...base, extra: 1 }).success).toBe(false);
    const many = Array.from({ length: MAX_ENGINES + 1 }, () => base);
    expect(catalogEngines.safeParse(many).success).toBe(false);
    expect(catalogEngines.safeParse(many.slice(1)).success).toBe(true);
  });
});
