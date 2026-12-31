import { describe, expect, it } from 'vitest';

import { claudeFailureReason } from '../src/worker/engines/claude/failure.js';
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
