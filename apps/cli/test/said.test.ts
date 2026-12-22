import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { buildContext } from '../src/commands/context.js';

import {
  alreadySaid,
  clearSaid,
  digestOf,
  readSaid,
  recordSaid,
  REPLY_CUT_LINE,
  replyText,
  splitSuggestion,
} from '../src/worker/said.js';
import { tmpFile } from './support/files.js';
import { useRig } from './support/harness.js';

const rig = useRig();

const dir = (): string => mkdtempSync(path.join(os.tmpdir(), 'said-'));

describe('what the agent said during a turn', () => {
  it('[cli-092] records, reads in order and clears the entries of a task', () => {
    const run = dir();
    recordSaid(run, 'taskAAAA', { kind: 'comment', digest: 'a' });
    recordSaid(run, 'taskAAAA', { kind: 'ask' });
    expect(readSaid(run, 'taskAAAA')).toEqual([{ kind: 'comment', digest: 'a' }, { kind: 'ask' }]);
    expect(readSaid(run, 'taskBBBB')).toEqual([]);
    clearSaid(run, 'taskAAAA');
    expect(readSaid(run, 'taskAAAA')).toEqual([]);
  });

  it('[cli-092] matches a comment whatever its whitespace, and any ask', () => {
    expect(digestOf('a  b\n c ')).toBe(digestOf('a b c'));
    const comment = [{ kind: 'comment', digest: digestOf('the answer') }] as const;
    expect(alreadySaid(comment, ' the\nanswer ')).toBe(true);
    expect(alreadySaid(comment, 'another answer')).toBe(false);
    expect(alreadySaid([{ kind: 'ask' }], 'anything')).toBe(true);
    expect(alreadySaid([], 'anything')).toBe(false);
  });

  it('[cli-091] cuts a long reply at a line break and points to the Transcript', () => {
    expect(replyText('short')).toBe('short');
    const cut = replyText(`${'x'.repeat(999)}\n`.repeat(100));
    expect(cut).toBe(`${Array(90).fill('x'.repeat(999)).join('\n')}\n\n${REPLY_CUT_LINE}`);
  });
});

describe('the suggested reply of a reply', () => {
  const block = (text: string): string => `<suggested-reply>${text}</suggested-reply>`;

  it('[cli-097] splits a trailing block from the body, whatever whitespace follows it', () => {
    expect(splitSuggestion(`summary\n\n${block(' Go ahead ')}\n`)).toEqual({
      body: 'summary',
      suggestion: 'Go ahead',
    });
  });

  it('[cli-097] drops an empty block and offers no suggestion', () => {
    expect(splitSuggestion(`summary\n${block('  ')}`)).toEqual({
      body: 'summary',
      suggestion: null,
    });
  });

  it.each([
    ['no block', 'summary'],
    ['a block that is not last', `${block('Go')}\nmore`],
    ['a close with no open', 'summary </suggested-reply>'],
    ['only the block', block('Go')],
  ])('[cli-097] leaves the reply as written for %s', (_name, reply) => {
    expect(splitSuggestion(reply)).toEqual({ body: reply, suggestion: null });
  });
});

describe('the commands that record what the agent said', () => {
  const question = JSON.stringify({
    questions: [
      {
        header: 'Q1',
        question: 'Which?',
        multiSelect: false,
        options: [
          { label: 'a', description: 'a' },
          { label: 'b', description: 'b' },
        ],
      },
    ],
  });

  it('[cli-092] a comment and an ask on the run task are recorded, and one on another task is not', async () => {
    const { stub, cli } = await rig({ env: { RUMO_TASK: 'taskAAAA' } });
    const { dirs } = buildContext(cli.test.rt, {});
    await stub.addTask({ id: 'taskAAAA', status: 'running' });
    await stub.addTask({ id: 'taskBBBB', status: 'running' });
    expect(await cli.run('comment', 'taskBBBB', 'elsewhere')).toBe(0);
    expect(readSaid(dirs.run, 'taskAAAA')).toEqual([]);
    expect(await cli.run('comment', 'taskAAAA', 'the', 'answer')).toBe(0);
    expect(await cli.run('ask', 'taskAAAA', '--file', tmpFile(question))).toBe(0);
    expect(readSaid(dirs.run, 'taskAAAA')).toEqual([
      { kind: 'comment', digest: digestOf('the answer') },
      { kind: 'ask' },
    ]);
  });

  it('[cli-092] a comment outside a run records nothing', async () => {
    const { stub, cli } = await rig();
    const { dirs } = buildContext(cli.test.rt, {});
    await stub.addTask({ id: 'taskAAAA', status: 'running' });
    expect(await cli.run('comment', 'taskAAAA', 'hello')).toBe(0);
    expect(readSaid(dirs.run, 'taskAAAA')).toEqual([]);
  });
});
