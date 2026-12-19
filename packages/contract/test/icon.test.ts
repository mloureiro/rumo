import { describe, expect, it } from 'vitest';
import { isIconInput, parseIcon, phosphorIcon } from '../src/index.js';

describe('icon', () => {
  it('[contract-019] accepts one emoji of every shape and parses it back as an emoji', () => {
    const emoji = ['🚀', '👍🏽', '👨‍👩‍👧', '🇵🇹', '1️⃣', '❤️'];
    for (const value of emoji) {
      expect(isIconInput(value)).toBe(true);
      expect(parseIcon(value)).toEqual({ kind: 'emoji', emoji: value });
    }
  });

  it('[contract-019] accepts ph: with a kebab-case name and parses it as a Phosphor icon', () => {
    expect(isIconInput('ph:rocket-launch')).toBe(true);
    expect(parseIcon('ph:rocket-launch')).toEqual({ kind: 'phosphor', name: 'rocket-launch' });
    expect(phosphorIcon('git-branch')).toBe('ph:git-branch');
    expect(isIconInput(`ph:a${'b'.repeat(63)}`)).toBe(true);
  });

  it('[contract-019] refuses a bad ph: name, two emoji and plain text as input', () => {
    const refused = [
      'ph:',
      'ph:Rocket',
      'ph:rocket_launch',
      'ph:-x',
      'ph:x-',
      `ph:a${'b'.repeat(64)}`,
      '🚀🚀',
      'abc',
      '',
    ];
    for (const value of refused) expect(isIconInput(value)).toBe(false);
  });

  it('[contract-019] parses a legacy or unrecognised stored value as text', () => {
    expect(parseIcon('abc')).toEqual({ kind: 'text', text: 'abc' });
    expect(parseIcon('ph:Bad')).toEqual({ kind: 'text', text: 'ph:Bad' });
  });
});
