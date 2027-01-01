import { describe, expect, it } from 'vitest';

import { claudeFailureReason, profileFailureReason } from '../src/worker/engines/claude/failure.js';
import type { EndpointProfile } from '../src/worker/engines/claude/profiles.js';
import { failureNote, homeRelative, staleNote } from '../src/worker/failure-note.js';

const base = {
  machine: 'studio',
  logPath: '/srv/ana/.local/state/rumo/logs/taskAAAA.log',
  homedir: '/srv/ana',
  exitCode: 1,
  reason: claudeFailureReason,
};
const ending =
  'The full log is in the Transcript and on studio at ~/.local/state/rumo/logs/taskAAAA.log.';

describe('failure notes', () => {
  it('[cli-093] an expired login names the machine and claude auth login', () => {
    const note = failureNote({
      ...base,
      result: { text: 'Failed to authenticate: OAuth session expired and could not be refreshed' },
    });
    expect(note).toBe(
      `The \`claude\` login on studio has expired or is missing. Run \`claude auth login\` on studio, then Retry.\n\n${ending}`,
    );
  });

  it('[cli-093] a usage limit says so and keeps the reset clause', () => {
    const plain = failureNote({ ...base, result: { text: 'Usage limit reached' } });
    expect(plain).toContain("Claude's usage limit on studio is reached. Retry once it resets.");
    const timed = failureNote({
      ...base,
      result: { text: 'Claude usage limit reached, resets at 5pm (Europe/Lisbon)\nmore' },
    });
    expect(timed).toContain('Retry once it resets (resets at 5pm (Europe/Lisbon)).');
  });

  it('[cli-093] another error shows its first non-empty line cut at 300 characters', () => {
    const note = failureNote({ ...base, result: { text: `\n  Boom happened\nsecond line` } });
    expect(note).toContain('The agent stopped with an error on studio: Boom happened.');
    expect(note).not.toContain('second line');
    const long = failureNote({ ...base, result: { text: 'x'.repeat(500) } });
    expect(long).toContain(`${'x'.repeat(300)}…`);
    expect(long).not.toContain('x'.repeat(301));
  });

  it('[cli-093] an error line ends with exactly one full stop whether or not it had one', () => {
    for (const text of ['Request failed.', 'Request failed']) {
      const note = failureNote({ ...base, result: { text } });
      expect(note).toContain('The agent stopped with an error on studio: Request failed.');
      expect(note).not.toContain('..');
    }
  });

  it('[cli-093] an error result with no text still gets a sentence', () => {
    expect(failureNote({ ...base, result: { text: '' } })).toContain(
      'The agent stopped with an error on studio.',
    );
  });

  it('[cli-093] no result gives the exit sentence, with killed when there is no code', () => {
    expect(failureNote({ ...base, result: null })).toContain(
      '`claude` exited on studio before it finished (exit 1).',
    );
    expect(failureNote({ ...base, result: null, exitCode: null })).toContain('(exit killed)');
  });

  it('[cli-093] every note ends with the transcript and log sentence and holds no raw log markup', () => {
    for (const result of [
      null,
      { text: 'Boom {"type":"x"}' },
      { text: 'not logged in' },
      { text: 'rate limit' },
    ]) {
      const note = failureNote({ ...base, result });
      expect(note.endsWith(ending)).toBe(true);
      expect(note).not.toContain('```');
    }
    expect(
      staleNote({
        reason: 'The worker is no longer running.',
        machine: 'studio',
        logPath: base.logPath,
        homedir: base.homedir,
      }),
    ).toBe(`The worker is no longer running.\n\n${ending}`);
  });

  it('[cli-093] a log outside the home directory keeps its full path', () => {
    expect(homeRelative('/var/log/a.log', '/srv/ana')).toBe('/var/log/a.log');
    expect(homeRelative('/srv/ana/x/a.log', '/srv/ana')).toBe('~/x/a.log');
  });
});

describe('the failure reasons of an endpoint profile', () => {
  const profile: EndpointProfile = {
    name: 'kimi',
    baseUrl: 'https://api.moonshot.ai/anthropic',
    key: 'sk-made-up-key-0123456789',
    models: { fable: 'm', opus: 'm', sonnet: 'm', haiku: 'm', subagent: 'm' },
    structuredOutputs: false,
  };
  const named = 'endpoint profile kimi (https://api.moonshot.ai/anthropic)';
  const reason = (result: { text: string } | null, exitCode: number | null = 1) =>
    profileFailureReason(profile)({ machine: 'studio', result, exitCode });

  it.each([
    ['401 text', { text: 'API Error: 401 {"error":{"type":"invalid_authentication_error"}}' }],
    ['unauthorized', { text: 'Unauthorized' }],
    ['the Claude login pattern', { text: 'Failed to authenticate: OAuth session expired' }],
  ])('[cli-212] %s says the key of the profile was refused and how to replace it', (_, result) => {
    expect(reason(result)).toBe(
      `The key of ${named} was refused on studio. Run \`rumo engines profile add kimi --replace\` on studio with a valid key, then Retry.`,
    );
  });

  it.each([
    [
      'a used-up balance, even when its text says limit',
      { text: 'exceeded_current_quota_error: limit of the balance' },
      `The balance of ${named} is used up. Top it up at the provider, then Retry.`,
    ],
    [
      'a rate limit error type',
      { text: 'rate_limit_reached_error: slow down' },
      `Endpoint profile kimi (https://api.moonshot.ai/anthropic) refused the request on studio: rate_limit_reached_error. Retry later.`,
    ],
    [
      'an overloaded engine',
      { text: '429 engine_overloaded_error' },
      `Endpoint profile kimi (https://api.moonshot.ai/anthropic) refused the request on studio: engine_overloaded_error. Retry later.`,
    ],
    [
      'the generic rate limit wording',
      { text: 'Rate limit exceeded' },
      `Endpoint profile kimi (https://api.moonshot.ai/anthropic) refused the request on studio: rate limited. Retry later.`,
    ],
    [
      'no result',
      null,
      `\`claude\` exited on studio before it finished, running on ${named} (exit 1).`,
    ],
    [
      'any other error',
      { text: 'Boom happened' },
      'The agent stopped with an error on studio: Boom happened.',
    ],
  ])('[cli-212] %s', (_, result, sentence) => {
    expect(reason(result)).toBe(sentence);
  });

  it('[cli-212] an exit with no code says killed and no sentence names the Claude login or holds the key', () => {
    expect(reason(null, null)).toContain('(exit killed)');
    for (const text of ['401', 'exceeded_current_quota_error', 'rate limit', 'other']) {
      const sentence = reason({ text });
      expect(sentence).not.toContain('claude auth login');
      expect(sentence).not.toContain(profile.key);
    }
  });
});
