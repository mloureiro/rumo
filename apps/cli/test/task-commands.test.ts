import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';

import { FEATURES } from '@rumo/contract';
import { bindings, seal } from '@rumo/sealing';
import { describe, expect, it } from 'vitest';

import { runCli } from '../src/commands/program.js';
import { saveEndpointProfile } from '../src/worker/engines/claude/profiles.js';
import { DEFAULT_PROJECT, type ApiStub } from './support/api-stub.js';
import { tmpDir, tmpFile } from './support/files.js';
import { useRig } from './support/harness.js';
import type { Cli } from './support/profile.js';

const rig = useRig();

const WITHOUT_ENGINES = FEATURES.filter((feature) => feature !== 'engines');

const uuid = (n: number): string =>
  `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;

async function noteText(stub: ApiStub, taskId: string, index = -1): Promise<string> {
  const notes = stub.notes.get(taskId) ?? [];
  const note = notes.at(index);
  if (note === undefined || note.author === 'server') throw new Error('no sealed note');
  return stub.open(
    bindings.note({ field: 'note.body', taskId, author: note.author, kind: note.kind }),
    note.body,
  );
}

const questions = (count: number) =>
  JSON.stringify({
    questions: Array.from({ length: count }, (_, index) => ({
      header: `Q${index + 1}`,
      question: `Which option ${index + 1}?`,
      multiSelect: false,
      options: [
        { label: 'first', description: 'the first', recommended: true },
        { label: 'second', description: 'the second' },
      ],
    })),
  });

describe('rumo tasks and rumo show', () => {
  it('[cli-013] lists the open tasks per status with id, priority and title, and filters by status and project', async () => {
    const { stub, cli } = await rig();
    await stub.addTask({ id: 'taskAAAA', title: 'alpha', status: 'backlog' });
    await stub.addTask({ id: 'taskBBBB', title: 'bravo', status: 'todo', priority: 'high' });
    await stub.addTask({ id: 'taskCCCC', title: 'charlie', status: 'done', closed: true });
    await stub.addTask({ id: 'taskDDDD', title: 'delta', status: 'backlog', projectId: uuid(7) });

    expect(await cli.run('tasks')).toBe(0);
    expect(cli.stdout()).toMatch(/backlog \(2\)/);
    expect(cli.stdout()).toMatch(/todo \(1\)\n\s+taskBBBB\s+high\s+bravo/);
    expect(cli.stdout()).not.toContain('taskCCCC');

    cli.reset();
    await cli.run('tasks', '--all');
    expect(cli.stdout()).toContain('taskCCCC');

    cli.reset();
    await cli.run('tasks', '--status', 'todo');
    expect(cli.stdout()).toContain('bravo');
    expect(cli.stdout()).not.toContain('alpha');

    cli.reset();
    await cli.run('tasks', '--json', '--project', uuid(7));
    const listed = JSON.parse(cli.stdout()) as { id: string; title: string }[];
    expect(listed.map((task) => task.id)).toEqual(['taskDDDD']);
    expect(listed[0]?.title).toBe('delta');
  });

  it('[cli-013] refuses an unknown status and a project id that is not an id with exit 2', async () => {
    const { cli } = await rig();
    expect(await cli.run('tasks', '--status', 'later')).toBe(2);
    expect(await cli.run('tasks', '--project', 'nope')).toBe(2);
  });

  it('[cli-013] shows a schedule occurrence whose title, icon and labels are sealed for its schedule', async () => {
    const { stub, cli } = await rig();
    await stub.addTask({ id: 'taskOCCR', title: 'placeholder', status: 'todo' });
    const schedule = { schedule: 'schedAAA' };
    stub.patch('taskOCCR', {
      scheduleId: 'schedAAA',
      title: await seal(stub.keys, bindings.title(schedule), 'Hourly sync check'),
      icon: await seal(stub.keys, bindings.icon(schedule), '🚀'),
      labels: await seal(stub.keys, bindings.labels(schedule), JSON.stringify(['ops'])),
    });

    expect(await cli.run('show', '--json', 'taskOCCR')).toBe(0);
    const parsed = JSON.parse(cli.stdout()) as {
      task: { title: string; icon: string | null; labels: string[] };
    };
    expect(parsed.task).toMatchObject({ title: 'Hourly sync check', icon: '🚀', labels: ['ops'] });
  });

  it('[cli-013] shows a task with its thread in order, in text and in JSON', async () => {
    const { stub, cli } = await rig();
    await stub.addTask({ id: 'taskAAAA', title: 'the title', input: 'the prompt', status: 'todo' });
    await stub.addNote('taskAAAA', { author: 'agent', kind: 'comment', text: 'agent note' });
    await stub.addNote('taskAAAA', { author: 'system', kind: 'event', text: 'system note' });

    expect(await cli.run('show', 'taskAAAA')).toBe(0);
    const text = cli.stdout();
    expect(text).toContain('# the title');
    expect(text).toContain('the prompt');
    expect(text.indexOf('agent note')).toBeLessThan(text.indexOf('system note'));

    cli.reset();
    expect(await cli.run('show', '--json', 'taskAAAA')).toBe(0);
    const parsed = JSON.parse(cli.stdout()) as {
      task: { id: string; title: string; status: string };
      notes: { text: string }[];
    };
    expect(parsed.task).toMatchObject({ id: 'taskAAAA', title: 'the title', status: 'todo' });
    expect(parsed.notes.map((note) => note.text)).toEqual(['agent note', 'system note']);
  });

  it('[cli-013] marks a field this machine cannot open instead of printing ciphertext', async () => {
    const { stub, cli } = await rig();
    await stub.addTask({ id: 'taskAAAA', status: 'todo' });
    stub.patch('taskAAAA', { title: `abe1.${'A'.repeat(60)}` });
    await cli.run('tasks', '--json');
    const [task] = JSON.parse(cli.stdout()) as { title: string | null; unreadable: string[] }[];
    expect(task?.title).toBeNull();
    expect(task?.unreadable).toContain('title');
    cli.reset();
    await cli.run('tasks');
    expect(cli.stdout()).toContain('(cannot decrypt)');
  });

  it('[cli-010] resolves a task by a unique prefix and by a link, and refuses both inside a run', async () => {
    const { stub, cli } = await rig();
    await stub.addTask({ id: 'abcdef0123', title: 'one' });
    await stub.addTask({ id: 'abcxyz9876', title: 'two' });
    expect(await cli.run('show', 'abcd')).toBe(0);
    expect(cli.stdout()).toContain('# one');
    cli.reset();
    expect(await cli.run('show', 'abc')).toBe(1);
    expect(cli.stderr()).toContain('matches 2 tasks');
    cli.reset();
    expect(await cli.run('show', `${stub.url}/t/abcdef0123`)).toBe(0);
    expect(cli.stdout()).toContain('# one');

    const inRun = await rig({ env: { RUMO_TASK: 'abcdef0123' } });
    await inRun.stub.addTask({ id: 'abcdef0123', title: 'one' });
    expect(await inRun.cli.run('show', 'abcd')).toBe(2);
  });
});

describe('rumo attach', () => {
  async function attachable() {
    const home = tmpDir();
    const made = await rig({
      config: `machine: test-machine\ndirs:\n  - id: ${uuid(1)}\n    path: ${home}\n`,
    });
    await made.stub.addTask({
      id: 'taskAAAA',
      status: 'needs-me',
      sessionId: '11111111-1111-4111-8111-111111111111',
      directoryId: uuid(1),
    });
    return { ...made, home };
  }

  it('[cli-014] resumes the session in the task directory and passes the exit status of claude on', async () => {
    const { cli, home } = await attachable();
    expect(await cli.run('attach', 'taskAAAA')).toBe(0);
    expect(cli.test.spawnCalls).toEqual([
      {
        file: 'claude',
        args: ['--resume', '11111111-1111-4111-8111-111111111111'],
        options: { cwd: home },
      },
    ]);
  });

  it('[cli-014] --fork and --desktop shape the claude arguments and cannot be combined', async () => {
    const { cli } = await attachable();
    await cli.run('attach', '--fork', 'taskAAAA');
    await cli.run('attach', '--desktop', 'taskAAAA');
    expect(cli.test.spawnCalls.map((call) => call.args)).toEqual([
      ['--resume', '11111111-1111-4111-8111-111111111111', '--fork-session'],
      ['--desktop', '--resume', '11111111-1111-4111-8111-111111111111'],
    ]);
    expect(await cli.run('attach', '--fork', '--desktop', 'taskAAAA')).toBe(2);
    expect(cli.test.spawnCalls).toHaveLength(2);
  });

  it('[cli-192] opens a Codex task in codex: resume, fork with --fork, and a usage error with --desktop', async () => {
    const { stub, cli, home } = await attachable();
    stub.patch('taskAAAA', { engine: 'codex' });
    expect(await cli.run('--dry-run', 'attach', 'taskAAAA')).toBe(0);
    expect(await cli.run('--dry-run', 'attach', '--fork', 'taskAAAA')).toBe(0);
    expect(cli.stdout().split('\n').filter(Boolean)).toEqual([
      `DRY codex resume 11111111-1111-4111-8111-111111111111  (in ${home})`,
      `DRY codex fork 11111111-1111-4111-8111-111111111111  (in ${home})`,
    ]);
    cli.reset();
    expect(await cli.run('attach', '--desktop', 'taskAAAA')).toBe(2);
    expect(cli.stderr()).toContain('Codex has no desktop app to attach to; drop --desktop');
    expect(cli.test.spawnCalls).toEqual([]);
    expect(await cli.run('attach', 'taskAAAA')).toBe(0);
    expect(cli.test.spawnCalls).toEqual([
      {
        file: 'codex',
        args: ['resume', '11111111-1111-4111-8111-111111111111'],
        options: { cwd: home },
      },
    ]);
  });

  it('[cli-192] follows the engine of the task agent when the task has none, and Claude from a server that does not announce engines', async () => {
    const home = tmpDir();
    const config = `machine: test-machine\ndirs:\n  - id: ${uuid(1)}\n    path: ${home}\nagents:\n  coder:\n    description: d\n    tools: [Bash]\n    engine: codex\n`;
    const seed = {
      id: 'taskAAAA',
      status: 'needs-me' as const,
      sessionId: '11111111-1111-4111-8111-111111111111',
      directoryId: uuid(1),
      agent: 'coder',
    };
    const withEngines = await rig({ config });
    await withEngines.stub.addTask(seed);
    expect(await withEngines.cli.run('--dry-run', 'attach', 'taskAAAA')).toBe(0);
    expect(withEngines.cli.stdout()).toMatch(/^DRY codex resume /);
    const without = await rig({
      config,
      board: { features: WITHOUT_ENGINES },
    });
    await without.stub.addTask({ ...seed, engine: 'codex' });
    expect(await without.cli.run('--dry-run', 'attach', 'taskAAAA')).toBe(0);
    expect(without.cli.stdout()).toMatch(/^DRY claude --resume /);
  });

  it('[cli-014] exits with the status of claude', async () => {
    const home = tmpDir();
    const { stub, cli } = await rig({
      config: `machine: test-machine\ndirs:\n  - id: ${uuid(1)}\n    path: ${home}\n`,
      spawn: () => 7,
    });
    await stub.addTask({
      id: 'taskAAAA',
      status: 'needs-me',
      sessionId: '11111111-1111-4111-8111-111111111111',
      directoryId: uuid(1),
    });
    expect(await cli.run('attach', 'taskAAAA')).toBe(7);
  });

  it('[cli-014] refuses a running task, an unknown directory and a run, and prints DRY on --dry-run', async () => {
    const { stub, cli } = await attachable();
    stub.patch('taskAAAA', { status: 'running' });
    expect(await cli.run('attach', 'taskAAAA')).toBe(2);
    stub.patch('taskAAAA', { status: 'needs-me', directoryId: null });
    expect(await cli.run('attach', 'taskAAAA')).toBe(2);
    expect(cli.stderr()).toContain('directory');
    stub.patch('taskAAAA', { directoryId: uuid(1) });
    cli.reset();
    expect(await cli.run('--dry-run', 'attach', 'taskAAAA')).toBe(0);
    expect(cli.stdout()).toMatch(/^DRY claude --resume /);
    expect(cli.test.spawnCalls).toHaveLength(0);

    const inRun = await rig({ env: { RUMO_TASK: 'taskAAAA' } });
    expect(await inRun.cli.run('attach', 'taskAAAA')).toBe(2);
  });

  it('[cli-218] refuses a task on an endpoint profile, saying the session stays on that endpoint, and opens nothing', async () => {
    const { stub, cli } = await attachable();
    saveEndpointProfile(
      cli.test.path('config'),
      {
        name: 'kimi',
        baseUrl: 'https://api.moonshot.ai/anthropic',
        key: 'sk-made-up-key-0123456789',
        models: { fable: 'm', opus: 'm', sonnet: 'm', haiku: 'm', subagent: 'm' },
        structuredOutputs: false,
      },
      false,
    );
    stub.patch('taskAAAA', { engine: 'claude:kimi' });
    expect(await cli.run('--dry-run', 'attach', 'taskAAAA')).toBe(2);
    expect(cli.stderr()).toContain(
      'This task runs on endpoint profile kimi; attaching opens Claude Code at Anthropic, which would resume the session on another endpoint. Answer the task on the board to resume it there.',
    );
    expect(cli.stdout()).toBe('');
    expect(cli.test.spawnCalls).toHaveLength(0);
  });
});

describe('rumo comment', () => {
  it('[cli-015] adds the words, stdin and a file as notes of the agent', async () => {
    const { stub, cli } = await rig({ stdin: 'from stdin\n' });
    await stub.addTask({ id: 'taskAAAA' });
    expect(await cli.run('comment', 'taskAAAA', 'step', '3', 'done')).toBe(0);
    expect(await noteText(stub, 'taskAAAA')).toBe('step 3 done');
    expect(await cli.run('comment', 'taskAAAA', '-')).toBe(0);
    expect(await noteText(stub, 'taskAAAA')).toBe('from stdin');
    expect(await cli.run('comment', 'taskAAAA', '--file', tmpFile('from a file\n'))).toBe(0);
    expect(await noteText(stub, 'taskAAAA')).toBe('from a file');
    const note = stub.notes.get('taskAAAA')?.[0];
    expect(note).toMatchObject({ author: 'agent', kind: 'comment' });
  });

  it('[cli-015] never reads a flag-like word of the note as an option', async () => {
    const { stub, cli } = await rig();
    await stub.addTask({ id: 'taskAAAA' });
    expect(await cli.run('comment', 'taskAAAA', 'pass', '--dry-run', 'now')).toBe(0);
    expect(await noteText(stub, 'taskAAAA')).toBe('pass --dry-run now');
  });

  it('[cli-015] attaches a suggested reply from text or from a file, and refuses it after the task', async () => {
    const { stub, cli } = await rig();
    await stub.addTask({ id: 'taskAAAA' });
    expect(await cli.run('comment', '--suggest', 'Yes, open it.', 'taskAAAA', 'ready')).toBe(0);
    const suggestion = (stub.notes.get('taskAAAA') ?? []).at(-1)?.suggestion;
    expect(suggestion).toBeDefined();
    expect(
      await stub.open(
        bindings.note({
          field: 'note.suggestion',
          taskId: 'taskAAAA',
          author: 'agent',
          kind: 'comment',
        }),
        suggestion ?? '',
      ),
    ).toBe('Yes, open it.');
    expect(
      await cli.run('comment', '--suggest-file', tmpFile('Reply from file'), 'taskAAAA', 'ready'),
    ).toBe(0);
    expect(await cli.run('comment', 'taskAAAA', '--suggest', 'late')).toBe(2);
    expect(
      await cli.run('comment', '--suggest', 'a', '--suggest-file', tmpFile('b'), 'taskAAAA', 'x'),
    ).toBe(2);
  });

  it('[cli-015] refuses a file outside /tmp and an empty note, and writes nothing on --dry-run', async () => {
    const { stub, cli } = await rig();
    await stub.addTask({ id: 'taskAAAA' });
    const outside = path.join(cli.test.root, 'note.txt');
    mkdirSync(cli.test.root, { recursive: true });
    expect(
      await cli.run('comment', 'taskAAAA', '--file', realpathSync(cli.test.root) + '/missing'),
    ).toBe(2);
    expect(await cli.run('comment', 'taskAAAA', '--file', outside)).toBe(2);
    expect(await cli.run('comment', 'taskAAAA')).toBe(2);
    expect(await cli.run('--dry-run', 'comment', 'taskAAAA', 'hello')).toBe(0);
    expect(cli.stdout()).toContain('DRY add-note');
    expect(stub.notes.get('taskAAAA') ?? []).toHaveLength(0);
  });
});

describe('rumo pr', () => {
  const url = 'https://github.com/acme/app/pull/17741';

  it('[cli-016] reports a pull request once and removes it again', async () => {
    const { stub, cli } = await rig();
    await stub.addTask({ id: 'taskAAAA' });
    expect(await cli.run('pr', 'taskAAAA', url)).toBe(0);
    expect(await cli.run('pr', 'taskAAAA', url)).toBe(0);
    const prs = stub.tasks.get('taskAAAA')?.prs ?? [];
    expect(prs).toHaveLength(1);
    expect(await stub.open(bindings.pr('taskAAAA'), prs[0]?.pr ?? '')).toBe(url);
    expect(await cli.run('pr', '--remove', 'taskAAAA', url)).toBe(0);
    expect(stub.tasks.get('taskAAAA')?.prs).toHaveLength(0);
    cli.reset();
    expect(await cli.run('pr', '--remove', 'taskAAAA', url)).toBe(0);
    expect(cli.stdout()).toContain('nothing changed');
  });

  it('[cli-016] refuses a URL that is not a GitHub pull request and the pull request the prompt names', async () => {
    const { stub, cli } = await rig();
    await stub.addTask({ id: 'taskAAAA', input: `/review-pr ${url}` });
    expect(await cli.run('pr', 'taskAAAA', 'https://example.com/pull/1')).toBe(2);
    expect(await cli.run('pr', '--remove', 'taskAAAA', url)).toBe(2);
    expect(cli.stderr()).toContain('the prompt of taskAAAA names');
  });
});

describe('rumo move', () => {
  it('[cli-017] moves a task and confirms with its link', async () => {
    const { stub, cli } = await rig();
    await stub.addTask({ id: 'taskAAAA', status: 'backlog' });
    expect(await cli.run('move', 'taskAAAA', 'Needs', 'me')).toBe(0);
    expect(stub.tasks.get('taskAAAA')?.status).toBe('needs-me');
    expect(cli.stdout()).toBe(`moved taskAAAA to needs-me  ${stub.url}/t/taskAAAA\n`);
  });

  it('[cli-017] --expect exits 3 and writes nothing when the status moved on', async () => {
    const { stub, cli } = await rig();
    await stub.addTask({ id: 'taskAAAA', status: 'todo' });
    expect(await cli.run('move', '--expect', 'backlog', 'taskAAAA', 'needs-me')).toBe(3);
    expect(cli.stderr()).toContain('is not in backlog any more');
    expect(stub.tasks.get('taskAAAA')?.status).toBe('todo');
    expect(await cli.run('move', 'taskAAAA', 'done', '--expect', 'todo')).toBe(0);
    expect(stub.tasks.get('taskAAAA')?.status).toBe('done');
  });

  it('[cli-017] waiting is not a move target and --expect is refused inside a run', async () => {
    const { stub, cli } = await rig();
    await stub.addTask({ id: 'taskAAAA', status: 'backlog' });
    expect(await cli.run('move', 'taskAAAA', 'waiting')).toBe(2);
    expect(stub.commands()).not.toContain('update-task');
    const inRun = await rig({ env: { RUMO_TASK: 'taskAAAA' } });
    await inRun.stub.addTask({ id: 'taskAAAA', status: 'running' });
    expect(await inRun.cli.run('move', '--expect', 'running', 'taskAAAA', 'needs-me')).toBe(2);
  });

  it('[cli-017] a refusal of the board from a run says not to move again', async () => {
    const { stub, cli } = await rig();
    await stub.addTask({ id: 'taskAAAA', status: 'todo' });
    stub.patch('taskAAAA', { status: 'todo' });
    expect(await cli.run('move', 'nosuchtask', 'done')).toBe(1);
  });

  it('[cli-017] a run that moves its own task to needs-me drops the watches of the task', async () => {
    const { stub, cli } = await rig({ env: { RUMO_TASK: 'taskAAAA' } });
    await stub.addTask({ id: 'taskAAAA', status: 'running', machine: 'test-machine' });
    expect(await cli.run('watch', 'taskAAAA', '--in', '30m', '--name', 'later')).toBe(0);
    expect(await cli.run('watches', 'taskAAAA')).toBe(0);
    expect(cli.stdout()).toContain('later');
    expect(await cli.run('move', 'taskAAAA', 'needs-me')).toBe(0);
    cli.reset();
    await cli.run('watches', 'taskAAAA');
    expect(cli.stdout()).toContain('has no open watch');
    expect(stub.watches.get('taskAAAA')).toBeNull();
  });
});

describe('rumo move of a proposal', () => {
  const refusal = (url: string) =>
    `taskAAAA was not moved: it is a proposal and waits in Backlog for the user's Start: ${url}/backlog. Tell the user it waits there. From inside a run, do not do its work in your own task.`;
  const switchHint =
    ' The user can also turn on "Agent may start its follow-ups" on the task it follows.';

  it.each([
    { server: 'with', features: FEATURES, hint: switchHint },
    {
      server: 'without',
      features: FEATURES.filter((feature) => feature !== 'follow-up-start'),
      hint: '',
    },
  ])(
    '[cli-122] a refused move to todo says what to do, $server follow-up-start',
    async ({ features, hint }) => {
      const { stub, cli } = await rig({ board: { features } });
      await stub.addTask({ id: 'taskAAAA', status: 'backlog', createdBy: 'agent' });
      stub.forbid('update-task');
      expect(await cli.run('move', 'taskAAAA', 'todo')).toBe(2);
      expect(cli.stderr()).toBe(`rumo: ${refusal(stub.url)}${hint}\n`);
    },
  );

  it.each([
    { what: "a user's task", createdBy: 'user', status: 'backlog', to: 'todo' },
    { what: 'a proposal moved elsewhere', createdBy: 'agent', status: 'backlog', to: 'done' },
    { what: "an agent's started task", createdBy: 'agent', status: 'needs-me', to: 'todo' },
  ] as const)('[cli-122] $what keeps the sentence of the server', async (row) => {
    const { stub, cli } = await rig();
    await stub.addTask({ id: 'taskAAAA', status: row.status, createdBy: row.createdBy });
    stub.forbid('update-task');
    expect(await cli.run('move', 'taskAAAA', row.to)).toBe(2);
    expect(cli.stderr()).toBe('rumo: taskAAAA was not moved: not for you (403 forbidden)\n');
  });
});

describe('rumo ask', () => {
  it('[cli-099] --help prints the shape of the question file and its limits', async () => {
    const { cli } = await rig();
    expect(await cli.run('ask', '--help')).toBe(0);
    const out = cli.test.captured.stdout;
    expect(out).toContain('"questions": [{"header"');
    expect(out).toContain(
      '1 to 4 questions, 2 to 4 options each, a header of at most 16 characters',
    );
  });

  it.each([1, 4])('[cli-018] posts %i questions and moves the task to needs-me', async (count) => {
    const { stub, cli } = await rig();
    await stub.addTask({ id: 'taskAAAA', status: 'running' });
    expect(await cli.run('ask', 'taskAAAA', '--file', tmpFile(questions(count)))).toBe(0);
    const note = stub.notes.get('taskAAAA')?.[0];
    expect(note).toMatchObject({ author: 'agent', kind: 'question' });
    const opened = await stub.open(
      bindings.note({
        field: 'note.questions',
        taskId: 'taskAAAA',
        author: 'agent',
        kind: 'question',
      }),
      note?.questions ?? '',
    );
    expect((JSON.parse(opened) as { questions: unknown[] }).questions).toHaveLength(count);
    expect(stub.tasks.get('taskAAAA')?.openQuestion).toBe(true);
    expect(cli.stdout()).toContain(`asked ${count} question`);
  });

  it.each([0, 5])('[cli-018] refuses %i questions and posts nothing', async (count) => {
    const { stub, cli } = await rig();
    await stub.addTask({ id: 'taskAAAA', status: 'running' });
    expect(await cli.run('ask', 'taskAAAA', '--file', tmpFile(questions(count)))).toBe(2);
    expect(stub.notes.get('taskAAAA') ?? []).toHaveLength(0);
  });

  it('[cli-018] refuses malformed question files', async () => {
    const { stub, cli } = await rig();
    await stub.addTask({ id: 'taskAAAA', status: 'running' });
    expect(await cli.run('ask', 'taskAAAA', '--file', tmpFile('not json'))).toBe(2);
    const oneOption = JSON.stringify({
      questions: [
        {
          header: 'H',
          question: 'Q?',
          multiSelect: false,
          options: [{ label: 'a', description: '' }],
        },
      ],
    });
    expect(await cli.run('ask', 'taskAAAA', '--file', tmpFile(oneOption))).toBe(2);
    expect(await cli.run('ask', 'taskAAAA')).toBe(2);
  });

  it('[cli-018] turns a 409 into do not ask again', async () => {
    const { stub, cli } = await rig();
    await stub.addTask({ id: 'taskAAAA', status: 'running' });
    expect(await cli.run('ask', 'taskAAAA', '--file', tmpFile(questions(1)))).toBe(0);
    cli.reset();
    expect(await cli.run('ask', 'taskAAAA', '--file', tmpFile(questions(1)))).toBe(2);
    expect(cli.stderr()).toMatch(/do not ask again/i);
    expect(stub.notes.get('taskAAAA')).toHaveLength(1);
  });
});

describe('rumo wait', () => {
  it('[cli-019] parks a running task until a time', async () => {
    const { stub, cli } = await rig({
      env: { RUMO_TASK: 'taskAAAA', RUMO_RUN: 'r'.repeat(20) },
    });
    await stub.addTask({ id: 'taskAAAA', status: 'running' });
    expect(await cli.run('wait', 'taskAAAA', '--in', '20m', '--reason', 'the deploy settles')).toBe(
      0,
    );
    const task = stub.tasks.get('taskAAAA');
    expect(task?.status).toBe('waiting');
    expect(task?.waitCheck).toBe(false);
    const wakeAt = new Date(task?.wakeAt ?? 0).getTime() - Date.now();
    expect(wakeAt).toBeGreaterThan(19 * 60_000);
    expect(wakeAt).toBeLessThan(21 * 60_000);
    expect(await noteText(stub, 'taskAAAA')).toContain('the deploy settles');
    expect(cli.stdout()).toContain('end your turn now');
  });

  it('[cli-019] stores a check on this machine, defaults to every 2m for 2h and publishes the watch', async () => {
    const { stub, cli } = await rig();
    await stub.addTask({ id: 'taskAAAA', status: 'running', machine: 'test-machine' });
    expect(await cli.run('wait', 'taskAAAA', '--check', 'test -f /tmp/ready')).toBe(0);
    expect(stub.tasks.get('taskAAAA')?.waitCheck).toBe(true);
    await cli.run('watches', 'taskAAAA', '--json');
    const [watch] = JSON.parse(cli.stdout().split('\n').slice(-2)[0] ?? '[]') as {
      name: string;
      everyMs: number;
      source: { kind: string; command: string };
    }[];
    expect(watch).toMatchObject({ name: 'wait', everyMs: 120_000, source: { kind: 'command' } });
    const document = JSON.parse(
      await stub.open(bindings.watches('taskAAAA'), stub.watches.get('taskAAAA') ?? ''),
    ) as { watches: { name: string; kind: string }[] };
    expect(document.watches).toMatchObject([{ name: 'wait', kind: 'command' }]);
    expect(JSON.stringify(document)).not.toContain('/tmp/ready');
  });

  it('[cli-019] refuses a bad plan: both ends, a check faster than 1m, more than 7 days, a restricted check', async () => {
    const { stub, cli } = await rig();
    await stub.addTask({ id: 'taskAAAA', status: 'running', machine: 'test-machine' });
    expect(await cli.run('wait', 'taskAAAA')).toBe(2);
    expect(await cli.run('wait', 'taskAAAA', '--in', '1h', '--check', 'true')).toBe(2);
    expect(await cli.run('wait', 'taskAAAA', '--check', 'true', '--every', '30s')).toBe(2);
    expect(await cli.run('wait', 'taskAAAA', '--in', '8d')).toBe(2);
    expect(await cli.run('wait', 'taskAAAA', '--in', '1h', '--every', '2m')).toBe(2);
    const restricted = await rig({ env: { RUMO_RESTRICTED: '1' } });
    await restricted.stub.addTask({ id: 'taskAAAA', status: 'running', machine: 'test-machine' });
    expect(await restricted.cli.run('wait', 'taskAAAA', '--check', 'true')).toBe(2);
    expect(await restricted.cli.run('wait', 'taskAAAA', '--in', '5m')).toBe(0);
  });

  it('[cli-019] a task that is not running cannot wait, and a refused wait leaves no check behind', async () => {
    const { stub, cli } = await rig();
    await stub.addTask({ id: 'taskAAAA', status: 'todo', machine: 'test-machine' });
    expect(await cli.run('wait', 'taskAAAA', '--check', 'true')).toBe(2);
    expect(await cli.run('wait', 'taskAAAA', '--in', '5m')).toBe(2);
    await cli.run('watches', 'taskAAAA');
    expect(cli.stdout()).toContain('has no open watch');
  });
});

describe('rumo add', () => {
  const projectA = uuid(10);
  const projectB = uuid(11);

  const RUN = 'runAAAAAAAAAAAAAA';
  const WITHOUT_FOLLOW_UP_START = FEATURES.filter((feature) => feature !== 'follow-up-start');

  async function withDirectories(
    options: {
      env?: Record<string, string>;
      features?: readonly string[];
      config?: string;
      parent?: { agent?: string; engine?: string };
    } = {},
  ) {
    const first = tmpDir();
    const second = tmpDir();
    const elsewhere = tmpDir();
    const made = await rig({
      cwd: first,
      env: options.env ?? { RUMO_TASK: 'parentAA', RUMO_START_DIR: first },
      ...(options.features === undefined ? {} : { board: { features: options.features } }),
      config: [
        'machine: test-machine',
        'dirs:',
        `  - id: ${uuid(1)}`,
        `    path: ${first}`,
        `  - id: ${uuid(2)}`,
        `    path: ${second}`,
        options.config ?? '',
      ].join('\n'),
    });
    made.stub.directories.set(uuid(1), { id: uuid(1), path: 'x', repo: null, projectId: projectA });
    made.stub.directories.set(uuid(2), { id: uuid(2), path: 'x', repo: null, projectId: projectB });
    await made.stub.addTask({
      id: 'parentAA',
      status: 'running',
      projectId: projectA,
      directoryId: uuid(1),
      machine: 'test-machine',
      ...options.parent,
    });
    return { ...made, first, second, elsewhere };
  }

  async function proposed(stub: ApiStub) {
    const child = [...stub.tasks.values()].find((task) => task.id !== 'parentAA');
    if (child === undefined) throw new Error('nothing was proposed');
    return {
      wire: child,
      title: await stub.open(bindings.title({ task: child.id }), child.title),
    };
  }

  it('[cli-024] proposes a Backlog follow-up in the parent project and its directory', async () => {
    const { stub, cli } = await withDirectories();
    const file = tmpFile('follow-up body');
    expect(
      await cli.run('add', '--title', 'followup', '--file', file, '--parent', 'parentAA'),
    ).toBe(0);
    const { wire, title } = await proposed(stub);
    expect(title).toBe('followup');
    expect(wire).toMatchObject({
      status: 'backlog',
      createdBy: 'agent',
      projectId: projectA,
      directoryId: uuid(1),
      machine: 'test-machine',
    });
    expect(
      await stub.open(
        bindings.input({ origin: { task: wire.id }, creator: 'agent', directoryId: uuid(1) }),
        wire.input,
      ),
    ).toBe('follow-up body');
    expect(cli.stdout()).toContain(`proposed ${wire.id} ${stub.url}/t/${wire.id}\n`);
  });

  it('[cli-024] --project picks one of the allowed directories of that project', async () => {
    const { stub, cli } = await withDirectories();
    const file = tmpFile('body');
    expect(
      await cli.run(
        'add',
        '--title',
        't',
        '--file',
        file,
        '--parent',
        'parentAA',
        '--project',
        projectB,
      ),
    ).toBe(0);
    expect((await proposed(stub)).wire).toMatchObject({
      projectId: projectB,
      directoryId: uuid(2),
    });
  });

  it('[cli-024] --here uses the directory this runs in instead of the parent', async () => {
    const { stub, cli } = await withDirectories();
    stub.patch('parentAA', { directoryId: uuid(2), projectId: projectB });
    expect(
      await cli.run(
        'add',
        '--title',
        't',
        '--file',
        tmpFile('b'),
        '--parent',
        'parentAA',
        '--here',
      ),
    ).toBe(0);
    expect((await proposed(stub)).wire.directoryId).toBe(uuid(1));
  });

  it('[cli-024] refuses a directory that is not allowed and proposes nothing', async () => {
    const { stub, cli, elsewhere } = await withDirectories();
    const outside = await rig({
      cwd: elsewhere,
      env: { RUMO_START_DIR: elsewhere },
      config: `machine: test-machine\ndirs:\n  - id: ${uuid(1)}\n    path: ${tmpDir()}\n`,
    });
    expect(await outside.cli.run('add', '--title', 't', '--file', tmpFile('b'))).toBe(2);
    expect(outside.cli.stderr()).toContain('not a listed directory');
    expect(outside.stub.commands()).not.toContain('add-task');
    expect(stub.tasks.size).toBe(1);
    expect(await cli.run('add', '--title', 't', '--file', tmpFile('b'))).toBe(0);
  });

  it('[cli-024] falls back to the directory the run started in when the working directory is unlisted', async () => {
    const { stub, cli, first, elsewhere } = await withDirectories();
    const moved = await rig({
      cwd: elsewhere,
      env: { RUMO_START_DIR: first },
      config: `machine: test-machine\ndirs:\n  - id: ${uuid(1)}\n    path: ${first}\n`,
    });
    expect(await moved.cli.run('add', '--title', 't', '--file', tmpFile('b'))).toBe(0);
    expect((await proposed(moved.stub)).wire.directoryId).toBe(uuid(1));
    expect(stub.commands()).not.toContain('add-task');
    expect(cli.stderr()).toBe('');
  });

  it('[cli-024] takes priority, lane, icon and labels, and prints id and url as JSON', async () => {
    const { stub, cli } = await withDirectories();
    expect(
      await cli.run(
        'add',
        '--title',
        't',
        '--file',
        tmpFile('b'),
        '--priority',
        'high',
        '--lane',
        'reviews',
        '--icon',
        '📦',
        '--label',
        'bug',
        '--label',
        'ui',
        '--json',
      ),
    ).toBe(0);
    const { wire } = await proposed(stub);
    expect(wire).toMatchObject({ priority: 'high', requestedLane: 'reviews' });
    expect(await stub.open(bindings.icon({ task: wire.id }), wire.icon ?? '')).toBe('📦');
    expect(
      JSON.parse(await stub.open(bindings.labels({ task: wire.id }), wire.labels ?? '')),
    ).toEqual(['bug', 'ui']);
    expect(JSON.parse(cli.stdout())).toMatchObject({
      id: wire.id,
      url: `${stub.url}/t/${wire.id}`,
    });
  });

  it('[cli-090] add --icon and set icon take a Phosphor icon and refuse a malformed one', async () => {
    const { stub, cli } = await withDirectories();
    expect(
      await cli.run('add', '--title', 't', '--file', tmpFile('b'), '--icon', 'ph:git-branch'),
    ).toBe(0);
    const { wire } = await proposed(stub);
    expect(await stub.open(bindings.icon({ task: wire.id }), wire.icon ?? '')).toBe(
      'ph:git-branch',
    );
    expect(await cli.run('add', '--title', 't', '--file', tmpFile('b'), '--icon', 'ph:Bad')).toBe(
      2,
    );
    expect(cli.stderr()).toContain('give one emoji or ph:<name>');
  });

  it('[cli-163] add --engine sends the engine on the draft, sends none without it, and refuses a value off the grammar', async () => {
    const { stub, cli } = await withDirectories();
    expect(
      await cli.run('add', '--title', 'one', '--file', tmpFile('b'), '--engine', 'codex'),
    ).toBe(0);
    expect(await cli.run('add', '--title', 'two', '--file', tmpFile('b'))).toBe(0);
    const [withEngine, without] = stub.bodies('add-task');
    expect(withEngine?.engine).toBe('codex');
    expect(without).not.toHaveProperty('engine');
    expect(
      await cli.run('add', '--title', 'bad', '--file', tmpFile('b'), '--engine', 'Not An Engine'),
    ).toBe(2);
    expect(cli.stderr()).toContain('is not an engine name');
    expect(stub.bodies('add-task')).toHaveLength(2);
  });

  it.each([
    ['a parent whose agent says Codex', { agent: 'coder' }, {}, 'codex'],
    ['an explicit --engine over the agent', { agent: 'coder' }, { flag: 'claude' }, 'claude'],
    ['a parent with its own engine', { agent: 'coder', engine: 'claude' }, {}, undefined],
    ['a parent with no agent', {}, {}, undefined],
    ['a command outside a run', { agent: 'coder' }, { outside: true }, undefined],
    ['a server without engines', { agent: 'coder' }, { features: WITHOUT_ENGINES }, undefined],
  ])(
    '[cli-229] a follow-up added in a run takes the engine its parent runs on: %s',
    async (
      _,
      parent,
      how: { flag?: string; outside?: boolean; features?: readonly string[] },
      sent,
    ) => {
      const { stub, cli } = await withDirectories({
        config: 'agents:\n  coder:\n    description: d\n    tools: [Bash]\n    engine: codex\n',
        parent,
        ...(how.outside === true ? { env: {} } : {}),
        ...(how.features === undefined ? {} : { features: how.features }),
      });
      const flag = how.flag === undefined ? [] : ['--engine', how.flag];
      expect(
        await cli.run(
          'add',
          '--title',
          't',
          '--file',
          tmpFile('b'),
          '--parent',
          'parentAA',
          ...flag,
        ),
      ).toBe(0);
      const [body] = stub.bodies('add-task');
      if (sent === undefined) expect(body).not.toHaveProperty('engine');
      else expect(body?.engine).toBe(sent);
    },
  );

  it('[cli-167] add --engine fails with the missing-feature message and sends nothing on a server without engines', async () => {
    const { stub, cli } = await withDirectories({ features: WITHOUT_ENGINES });
    expect(
      await cli.run('add', '--title', 'one', '--file', tmpFile('b'), '--engine', 'codex'),
    ).toBe(1);
    expect(cli.stderr()).toContain('lacks the feature "engines"');
    expect(stub.bodies('add-task')).toEqual([]);
  });

  it('[cli-169] add --engine names an engine this machine lacks in one note line and still sends the task', async () => {
    const { stub, cli } = await withDirectories();
    expect(
      await cli.run('add', '--title', 'one', '--file', tmpFile('b'), '--engine', 'codex'),
    ).toBe(0);
    expect(cli.stderr()).toContain(
      'note: this machine has no codex; the task waits for a machine that has it',
    );
    expect(stub.bodies('add-task')).toHaveLength(1);
    cli.reset();
    expect(
      await cli.run('add', '--title', 'two', '--file', tmpFile('b'), '--engine', 'claude'),
    ).toBe(0);
    expect(cli.stderr()).not.toContain('note:');
  });

  it('[cli-024] refuses a bad priority, lane, icon, label and an empty prompt', async () => {
    const { cli } = await withDirectories();
    const file = tmpFile('b');
    for (const extra of [
      ['--priority', 'now'],
      ['--lane', 'no/pe'],
      ['--icon', 'ab'],
      ['--label', '-bad'],
    ]) {
      expect(await cli.run('add', '--title', 't', '--file', file, ...extra)).toBe(2);
    }
    expect(await cli.run('add', '--title', 't', '--file', tmpFile(''))).toBe(2);
    expect(await cli.run('add', '--title', ' ', '--file', file)).toBe(2);
  });

  it('[cli-039] uses the host default project only when no parent or --project names one', async () => {
    const dir = tmpDir();
    const { stub, cli } = await rig({
      cwd: dir,
      config: `machine: test-machine\nproject: ${projectB}\ndirs:\n  - id: ${uuid(1)}\n    path: ${dir}\n`,
    });
    stub.directories.set(uuid(1), { id: uuid(1), path: 'x', repo: null, projectId: projectB });
    await stub.addTask({ id: 'parentAA', projectId: projectA });
    expect(await cli.run('add', '--title', 'a', '--file', tmpFile('b'))).toBe(0);
    expect(
      await cli.run('add', '--title', 'b', '--file', tmpFile('b'), '--parent', 'parentAA'),
    ).toBe(0);
    const children = [...stub.tasks.values()].filter((task) => task.id !== 'parentAA');
    expect(children.map((task) => task.projectId).sort()).toEqual([projectA, projectB].sort());
  });

  const inOwnRun = { RUMO_TASK: 'parentAA', RUMO_RUN: RUN };

  it.each([
    { from: 'its own run', env: inOwnRun, parent: 'parentAA', features: FEATURES, sent: RUN },
    {
      from: 'a run of another task',
      env: inOwnRun,
      parent: 'otherAAA',
      features: FEATURES,
      sent: undefined,
    },
    { from: 'outside a run', env: {}, parent: 'parentAA', features: FEATURES, sent: undefined },
    {
      from: 'its own run against a server without follow-up-start',
      env: inOwnRun,
      parent: 'parentAA',
      features: WITHOUT_FOLLOW_UP_START,
      sent: undefined,
    },
  ])('[cli-118] add from $from sends run $sent', async ({ env, parent, features, sent }) => {
    const { stub, cli } = await withDirectories({ env, features });
    await stub.addTask({ id: 'otherAAA', projectId: projectA, directoryId: uuid(1) });
    expect(await cli.run('add', '--title', 't', '--file', tmpFile('b'), '--parent', parent)).toBe(
      0,
    );
    expect(stub.bodies('add-task').at(-1)?.run).toBe(sent);
  });

  describe('where the card landed', () => {
    async function added(startsFollowUps: boolean, ...extra: string[]) {
      const made = await withDirectories({ env: inOwnRun });
      made.stub.patch('parentAA', { startsFollowUps, run: RUN });
      await made.stub.addTask({ id: 'blockAAA', status: 'todo' });
      const code = await made.cli.run(
        'add',
        '--title',
        't',
        '--file',
        tmpFile('b'),
        '--parent',
        'parentAA',
        ...extra,
      );
      expect(code).toBe(0);
      const id = made.stub.bodies('add-task').at(-1)?.id as string;
      return { ...made, id, url: `${made.stub.url}/t/${id}` };
    }

    const waiting = ['--waits-for', 'blockAAA'];

    it('[cli-119] a proposal is said to wait in Backlog for the Start, with its link', async () => {
      const { cli, stub, id, url } = await added(false);
      expect(cli.stdout()).toBe(
        `proposed ${id} ${url}\nIt waits in Backlog for the user's Start: ${stub.url}/backlog\n`,
      );
    });

    it.each([
      { extra: [], line: 'It is in Todo and starts by itself.' },
      { extra: waiting, line: 'It is in Todo and starts once the tasks it waits for are done.' },
    ])('[cli-119] a started follow-up prints "$line"', async ({ extra, line }) => {
      const { cli, id, url } = await added(true, ...extra);
      expect(cli.stdout()).toBe(`started ${id} ${url}\n${line}\n`);
    });

    it.each([
      { starts: false, extra: [], status: 'backlog' },
      { starts: true, extra: [], status: 'todo' },
      { starts: true, extra: waiting, status: 'todo' },
    ])(
      '[cli-119] --json names the status $status and links the Backlog of a proposal only',
      async ({ starts, extra, status }) => {
        const { cli, stub, id, url } = await added(starts, '--json', ...extra);
        expect(JSON.parse(cli.stdout())).toEqual({
          id,
          url,
          status,
          ...(starts ? {} : { backlogUrl: `${stub.url}/backlog` }),
        });
      },
    );
  });

  describe('the same add run again', () => {
    const ADDED_ONCE =
      'The task may have been added. Run the same command again within 10 minutes: it is added once.';
    const REPEATS_ADD = 'so this repeats that one and it is added once';

    const attemptsDir = (cli: Cli): string => cli.test.path('state', 'add-attempts');

    const followUp = () => [
      'add',
      '--title',
      'followup',
      '--file',
      tmpFile('follow-up body'),
      '--parent',
      'parentAA',
    ];

    const cards = (stub: ApiStub) => [...stub.tasks.keys()].filter((id) => id !== 'parentAA');

    const sentIds = (stub: ApiStub): unknown[] => stub.bodies('add-task').map((body) => body.id);

    it('[cli-140] an add whose answer is lost is one card when the same command runs again', async () => {
      const { stub, cli } = await withDirectories();
      const args = followUp();
      stub.loseAnswerOnce('add-task');
      const firstCode = await cli.run(...args);
      const firstError = cli.stderr();
      cli.reset();
      const againCode = await cli.run(...args);

      expect(cards(stub)).toHaveLength(1);
      const [id] = cards(stub);
      expect(sentIds(stub)).toEqual([id, id]);
      expect([firstCode, againCode]).toEqual([1, 0]);
      expect(firstError).toContain(ADDED_ONCE);
      expect(firstError).not.toContain(REPEATS_ADD);
      expect(cli.stderr()).toMatch(
        /^rumo: the same task got no answer at .+, so this repeats that one and it is added once$/m,
      );
      expect(cli.stdout()).toContain(`proposed ${id} ${stub.url}/t/${id}\n`);
      expect(readdirSync(attemptsDir(cli))).toEqual([]);
    });

    it('[cli-140] a lost follow-up that starts by itself is one started task, repeated', async () => {
      const { stub, cli } = await withDirectories({ env: inOwnRun });
      stub.patch('parentAA', { startsFollowUps: true, run: RUN });
      const args = followUp();
      stub.loseAnswerOnce('add-task');
      expect(await cli.run(...args)).toBe(1);
      expect(await cli.run(...args)).toBe(0);
      const [id, ...others] = cards(stub);
      expect(others).toEqual([]);
      expect(cli.stdout()).toBe(
        `started ${id} ${stub.url}/t/${id}\nIt is in Todo and starts by itself.\n`,
      );
    });

    it('[cli-141] an add that got an answer is over', async () => {
      const { stub, cli } = await withDirectories();
      const args = followUp();
      expect(await cli.run(...args)).toBe(0);
      expect(await cli.run(...args)).toBe(0);
      expect(cards(stub)).toHaveLength(2);
      expect(cli.stderr()).not.toContain(REPEATS_ADD);
    });

    const anotherPart: {
      part: string;
      change: () => string[];
      rehomed?: { directory: string; projectId: string };
      features?: readonly string[];
    }[] = [
      { part: 'title', change: () => ['--title', 'another'] },
      { part: 'prompt', change: () => ['--file', tmpFile('another body')] },
      { part: 'parent', change: () => ['--parent', 'otherAAA'] },
      {
        part: 'directory',
        change: () => ['--here'],
        rehomed: { directory: uuid(1), projectId: projectB },
      },
      {
        part: 'project',
        change: () => ['--project', projectA],
        features: FEATURES.filter((feature) => feature !== 'directories'),
      },
      { part: 'task it waits for', change: () => ['--waits-for', 'blockAAA'] },
      { part: 'priority', change: () => ['--priority', 'high'] },
      { part: 'lane', change: () => ['--lane', 'reviews'] },
      { part: 'icon', change: () => ['--icon', 'ph:git-branch'] },
      { part: 'label', change: () => ['--label', 'bug'] },
    ];

    it.each(anotherPart)(
      '[cli-141] after a lost add, another $part is another card',
      async ({ change, rehomed, features = FEATURES }) => {
        const { stub, cli } = await withDirectories({ features });
        if (rehomed !== undefined) {
          const { directory: id, projectId } = rehomed;
          stub.directories.set(id, { id, path: 'x', repo: null, projectId });
        }
        stub.patch('parentAA', { directoryId: uuid(2), projectId: projectB });
        await stub.addTask({ id: 'otherAAA', projectId: projectB, directoryId: uuid(2) });
        await stub.addTask({ id: 'blockAAA', status: 'todo' });
        const args = followUp();
        stub.loseAnswerOnce('add-task');
        expect(await cli.run(...args)).toBe(1);
        expect(await cli.run(...args, ...change())).toBe(0);
        expect(new Set(sentIds(stub)).size).toBe(2);
      },
    );

    it('[cli-141] the same add from the run of another task is another card', async () => {
      const { stub, cli } = await withDirectories();
      const args = followUp();
      stub.loseAnswerOnce('add-task');
      expect(await cli.run(...args)).toBe(1);
      const otherRun = { ...cli.test.rt, env: { ...cli.test.rt.env, RUMO_TASK: 'otherAAA' } };
      expect(await runCli(args, otherRun)).toBe(0);
      expect(new Set(sentIds(stub)).size).toBe(2);
    });

    it('[cli-141] a try older than 10 minutes is not repeated', async () => {
      const { stub, cli } = await withDirectories();
      const args = followUp();
      stub.loseAnswerOnce('add-task');
      expect(await cli.run(...args)).toBe(1);
      const [name] = readdirSync(attemptsDir(cli));
      const file = `${attemptsDir(cli)}/${name}`;
      const stored = JSON.parse(readFileSync(file, 'utf8')) as { id: string };
      const old = new Date(Date.now() - 11 * 60_000).toISOString();
      writeFileSync(file, JSON.stringify({ id: stored.id, at: old }));
      expect(await cli.run(...args)).toBe(0);
      expect(new Set(sentIds(stub)).size).toBe(2);
    });

    const clockEnv = (offset: string) => ({
      RUMO_TASK: 'parentAA',
      RUMO_E2E: '1',
      RUMO_CLOCK_OFFSET_FILE: offset,
    });

    const storedTry = (cli: Cli) => {
      const [name] = readdirSync(attemptsDir(cli));
      return JSON.parse(readFileSync(`${attemptsDir(cli)}/${name}`, 'utf8')) as { at: string };
    };

    async function heldAdd(env?: Record<string, string>) {
      const made = await withDirectories(env === undefined ? {} : { env });
      const release = made.stub.holdCommand('add-task');
      made.stub.loseAnswerOnce('add-task');
      const running = made.cli.run(...followUp());
      await expect.poll(() => made.stub.bodies('add-task').length).toBe(1);
      return { ...made, release, running };
    }

    it('[cli-141] the 10 minutes start when the try ends with no answer', async () => {
      const offset = tmpFile('0');
      const { cli, release, running } = await heldAdd(clockEnv(offset));
      writeFileSync(offset, '45');
      const lostAt = Date.now() + 45_000;
      release();
      expect(await running).toBe(1);
      expect(Date.parse(storedTry(cli).at)).toBeGreaterThanOrEqual(lostAt);
    });

    it('[cli-141] a repeat with no answer starts the 10 minutes again', async () => {
      const offset = tmpFile('0');
      const { stub, cli } = await withDirectories({ env: clockEnv(offset) });
      const args = followUp();
      stub.loseAnswerOnce('add-task');
      expect(await cli.run(...args)).toBe(1);
      writeFileSync(offset, `${9 * 60}`);
      stub.loseAnswerOnce('add-task');
      expect(await cli.run(...args)).toBe(1);
      writeFileSync(offset, `${11 * 60}`);
      expect(await cli.run(...args)).toBe(0);
      const [first, ...repeats] = sentIds(stub);
      expect(repeats).toEqual([first, first]);
    });

    it('[cli-141] a try that was replaced meanwhile is not written back', async () => {
      const { cli, release, running } = await heldAdd();
      const [name] = readdirSync(attemptsDir(cli));
      const file = `${attemptsDir(cli)}/${name}`;
      const newer = JSON.stringify({ id: 'newerAAA', at: new Date().toISOString() });
      writeFileSync(file, newer);
      release();
      expect(await running).toBe(1);
      expect(readFileSync(file, 'utf8')).toBe(newer);
    });

    it('[cli-141] a time that cannot be written again leaves the error as it is', async () => {
      const { cli, release, running } = await heldAdd();
      chmodSync(attemptsDir(cli), 0o500);
      release();
      const code = await running;
      chmodSync(attemptsDir(cli), 0o700);
      expect(code).toBe(1);
      expect(cli.stderr()).toContain(ADDED_ONCE);
    });

    it('[cli-141] a refused repeat keeps the id of the earlier try', async () => {
      const { stub, cli } = await withDirectories();
      const args = followUp();
      stub.loseAnswerOnce('add-task');
      expect(await cli.run(...args)).toBe(1);
      stub.refuse('add-task', 409);
      const before = storedTry(cli).at;
      expect(await cli.run(...args)).toBe(1);
      expect(storedTry(cli).at).toBe(before);
      expect(await cli.run(...args)).toBe(1);
      const [first, ...repeats] = sentIds(stub);
      expect(repeats).toEqual([first, first]);
    });

    it('[cli-141] an add refused on its first try is over', async () => {
      const { stub, cli } = await withDirectories();
      const args = followUp();
      stub.refuse('add-task', 409);
      expect(await cli.run(...args)).toBe(1);
      expect(await cli.run(...args)).toBe(1);
      expect(new Set(sentIds(stub)).size).toBe(2);
      expect(cli.stderr()).not.toContain(REPEATS_ADD);
    });

    it('[cli-142] a repeat of a card that moved on names its status', async () => {
      const { stub, cli } = await withDirectories();
      const args = followUp();
      stub.loseAnswerOnce('add-task');
      expect(await cli.run(...args)).toBe(1);
      const [id = ''] = cards(stub);
      stub.patch(id, { status: 'running' });
      expect(await cli.run(...args)).toBe(0);
      expect(cli.stdout()).toBe(
        `added ${id} ${stub.url}/t/${id}\nIt was added by an earlier try and its status is now running.\n`,
      );
    });

    it('[cli-143] a try keeps neither title nor prompt, and --dry-run keeps none', async () => {
      const { stub, cli } = await withDirectories();
      const args = followUp();
      expect(await cli.run('--dry-run', ...args)).toBe(0);
      expect(existsSync(attemptsDir(cli))).toBe(false);
      stub.loseAnswerOnce('add-task');
      expect(await cli.run(...args)).toBe(1);
      const [name] = readdirSync(attemptsDir(cli));
      expect(readFileSync(`${attemptsDir(cli)}/${name}`, 'utf8')).not.toMatch(/follow/);
    });
  });

  describe('--waits-for', () => {
    async function withBlockers() {
      const made = await rig();
      await made.stub.addTask({ id: 'blockAAA', status: 'todo' });
      await made.stub.addTask({ id: 'blockBBB', status: 'todo' });
      return made;
    }

    it('[cli-088] sends a draft whose waitsFor holds every resolved task', async () => {
      const { stub, cli } = await withBlockers();
      expect(
        await cli.run(
          'add',
          '--title',
          't',
          '--file',
          tmpFile('b'),
          '--waits-for',
          'blockAAA',
          '--waits-for',
          'blockBBB',
        ),
      ).toBe(0);
      expect(stub.bodies('add-task').at(-1)?.waitsFor).toEqual(['blockAAA', 'blockBBB']);
    });

    it('[cli-088] sends no waitsFor key when no task is named', async () => {
      const { stub, cli } = await withBlockers();
      expect(await cli.run('add', '--title', 't', '--file', tmpFile('b'))).toBe(0);
      expect(stub.bodies('add-task').at(-1)).not.toHaveProperty('waitsFor');
    });

    it('[cli-088] stops before sending when a value does not resolve to a task', async () => {
      const { stub, cli } = await withBlockers();
      expect(
        await cli.run(
          'add',
          '--title',
          't',
          '--file',
          tmpFile('b'),
          '--waits-for',
          'blockAAA',
          '--waits-for',
          'nothere1',
        ),
      ).toBe(1);
      expect(stub.commands()).not.toContain('add-task');
    });

    it('[cli-088] refuses more than twenty tasks with a usage error and sends nothing', async () => {
      const { stub, cli } = await withBlockers();
      const many = Array.from({ length: 21 }, () => ['--waits-for', 'blockAAA']).flat();
      expect(await cli.run('add', '--title', 't', '--file', tmpFile('b'), ...many)).toBe(2);
      expect(stub.commands()).not.toContain('add-task');
    });

    it('[cli-088] stops with the feature message against a server without dependencies', async () => {
      const old = await rig({ board: { features: ['projects'] } });
      await old.stub.addTask({ id: 'blockAAA', status: 'todo' });
      expect(
        await old.cli.run('add', '--title', 't', '--file', tmpFile('b'), '--waits-for', 'blockAAA'),
      ).toBe(1);
      expect(old.cli.stderr()).toContain('lacks the feature "dependencies"');
      expect(old.stub.commands()).not.toContain('add-task');
    });
  });
});

describe('rumo tasks for a held task', () => {
  it('[cli-089] says a held task waits for another task or for a free slot of its schedule', async () => {
    const { stub, cli } = await rig();
    await stub.addTask({ id: 'taskAAAA', title: 'alpha', status: 'todo' });
    stub.patch('taskAAAA', { held: true });
    expect(await cli.run('tasks')).toBe(0);
    expect(cli.stdout()).toContain('(waits for another task or for a free slot of its schedule)');
  });
});

describe('rumo polish', () => {
  it('[cli-025] posts a polish note on the task of the run and changes nothing', async () => {
    const { stub, cli } = await rig({ env: { RUMO_TASK: 'runTask1' } });
    await stub.addTask({ id: 'runTask1', status: 'running' });
    await stub.addTask({ id: 'target01', status: 'backlog', title: 'rough' });
    const before = stub.tasks.get('target01');
    expect(
      await cli.run('polish', 'target01', '--title', 'Fix the export', '--file', tmpFile('a plan')),
    ).toBe(0);
    expect(stub.tasks.get('target01')).toEqual(before);
    const note = stub.notes.get('runTask1')?.[0];
    expect(note).toMatchObject({ author: 'agent', kind: 'polish' });
    expect(JSON.parse(await noteText(stub, 'runTask1'))).toEqual({
      target: 'target01',
      title: 'Fix the export',
      prompt: 'a plan',
    });
  });

  it('[cli-025] only works inside a run and not for the task of the run itself', async () => {
    const { stub, cli } = await rig();
    await stub.addTask({ id: 'target01', status: 'backlog' });
    expect(await cli.run('polish', 'target01', '--title', 't', '--file', tmpFile('p'))).toBe(2);
    const inRun = await rig({ env: { RUMO_TASK: 'runTask1' } });
    await inRun.stub.addTask({ id: 'runTask1', status: 'running' });
    expect(await inRun.cli.run('polish', 'runTask1', '--title', 't', '--file', tmpFile('p'))).toBe(
      2,
    );
    expect(
      await inRun.cli.run('polish', 'target01', '--title', 'two\nlines', '--file', tmpFile('p')),
    ).toBe(2);
    expect(await inRun.cli.run('polish', 'target01', '--title', 't', '--file', tmpFile(''))).toBe(
      2,
    );
  });
});

const REPEATS = 'so this repeats that one and it is written once';
const WRITTEN_ONCE =
  'It may have been written. Run the same command again within 10 minutes: it is written once.';

const noteIds = (stub: ApiStub, command: string): unknown[] =>
  stub.bodies(command).map((body) => body.noteId);

describe('a note of the agent run again', () => {
  const attemptsDir = (cli: Cli): string => cli.test.path('state', 'note-attempts');

  async function commented() {
    const rigged = await rig();
    await rigged.stub.addTask({ id: 'taskAAAA' });
    await rigged.stub.addTask({ id: 'taskBBBB' });
    return rigged;
  }

  it('[cli-135] a comment whose answer is lost is one note when the same command runs again', async () => {
    const { stub, cli } = await commented();
    stub.loseAnswerOnce('add-note');
    expect(await cli.run('comment', 'taskAAAA', 'step 3 done')).toBe(1);
    expect(cli.stderr()).toContain(WRITTEN_ONCE);
    expect(cli.stderr()).not.toContain(REPEATS);
    cli.reset();
    expect(await cli.run('comment', 'taskAAAA', 'step 3 done')).toBe(0);
    expect(cli.stderr()).toContain(REPEATS);
    expect(stub.notes.get('taskAAAA')).toHaveLength(1);
    const [first, again] = noteIds(stub, 'add-note');
    expect(first).toEqual(expect.any(String));
    expect(again).toBe(first);
    expect(readdirSync(attemptsDir(cli))).toEqual([]);
  });

  it('[cli-135] a connection that drops after the headers is a try with no answer', async () => {
    const { stub, cli } = await commented();
    stub.cutAnswerOnce('add-note');
    expect(await cli.run('comment', 'taskAAAA', 'done')).toBe(1);
    expect(cli.stderr()).toContain(WRITTEN_ONCE);
    expect(await cli.run('comment', 'taskAAAA', 'done')).toBe(0);
    expect(stub.notes.get('taskAAAA')).toHaveLength(1);
  });

  it('[cli-135] a polished prompt whose answer is lost is one note when the same command runs again', async () => {
    const { stub, cli } = await rig({ env: { RUMO_TASK: 'runTask1' } });
    await stub.addTask({ id: 'runTask1', status: 'running' });
    await stub.addTask({ id: 'target01', status: 'backlog' });
    const args = ['polish', 'target01', '--title', 'Fix it', '--file', tmpFile('a plan')];
    stub.loseAnswerOnce('add-note');
    expect(await cli.run(...args)).toBe(1);
    cli.reset();
    expect(await cli.run(...args)).toBe(0);
    expect(cli.stderr()).toContain(REPEATS);
    expect(stub.notes.get('runTask1')).toHaveLength(1);
    const [first, again] = noteIds(stub, 'add-note');
    expect(first).toEqual(expect.any(String));
    expect(again).toBe(first);
  });

  it('[cli-135] a try the server failed with a 500 is repeated with the same id', async () => {
    const { stub, cli } = await commented();
    stub.failOnce('add-note');
    expect(await cli.run('comment', 'taskAAAA', 'done')).toBe(1);
    expect(cli.stderr()).toContain(WRITTEN_ONCE);
    expect(await cli.run('comment', 'taskAAAA', 'done')).toBe(0);
    const [first, again] = noteIds(stub, 'add-note');
    expect(again).toBe(first);
  });

  it('[cli-136] another text, another suggested reply or another task is another message', async () => {
    const { stub, cli } = await commented();
    stub.loseAnswerOnce('add-note');
    expect(await cli.run('comment', 'taskAAAA', 'done')).toBe(1);
    expect(await cli.run('comment', 'taskAAAA', 'done too')).toBe(0);
    expect(await cli.run('comment', '--suggest', 'go', 'taskAAAA', 'done')).toBe(0);
    expect(await cli.run('comment', 'taskBBBB', 'done')).toBe(0);
    expect(new Set(noteIds(stub, 'add-note')).size).toBe(4);
  });

  it('[cli-136] a repeat that is refused keeps the id of the earlier try', async () => {
    const { stub, cli } = await commented();
    stub.loseAnswerOnce('add-note');
    expect(await cli.run('comment', 'taskAAAA', 'done')).toBe(1);
    stub.refuse('add-note', 409);
    expect(await cli.run('comment', 'taskAAAA', 'done')).toBe(1);
    expect(await cli.run('comment', 'taskAAAA', 'done')).toBe(1);
    const [first, ...repeats] = noteIds(stub, 'add-note');
    expect(repeats).toEqual([first, first]);
  });

  it('[cli-136] a repeat with no answer starts the 10 minutes again', async () => {
    const offset = tmpFile('0');
    const { stub, cli } = await rig({
      env: { RUMO_E2E: '1', RUMO_CLOCK_OFFSET_FILE: offset },
    });
    await stub.addTask({ id: 'taskAAAA' });
    stub.loseAnswerOnce('add-note');
    expect(await cli.run('comment', 'taskAAAA', 'done')).toBe(1);
    writeFileSync(offset, `${9 * 60}`);
    stub.loseAnswerOnce('add-note');
    expect(await cli.run('comment', 'taskAAAA', 'done')).toBe(1);
    writeFileSync(offset, `${11 * 60}`);
    expect(await cli.run('comment', 'taskAAAA', 'done')).toBe(0);
    const [first, ...repeats] = noteIds(stub, 'add-note');
    expect(repeats).toEqual([first, first]);
  });

  it('[cli-136] a comment that got an answer is over', async () => {
    const { stub, cli } = await commented();
    expect(await cli.run('comment', 'taskAAAA', 'continue')).toBe(0);
    expect(await cli.run('comment', 'taskAAAA', 'continue')).toBe(0);
    expect(stub.notes.get('taskAAAA')).toHaveLength(2);
    expect(cli.stderr()).not.toContain(REPEATS);
  });

  it('[cli-136] an answer does not end a newer try of the same message', async () => {
    const { stub, cli } = await commented();
    const release = stub.holdCommand('add-note');
    const running = cli.run('comment', 'taskAAAA', 'done');
    await expect.poll(() => stub.bodies('add-note').length).toBe(1);
    const [name] = readdirSync(attemptsDir(cli));
    const file = `${attemptsDir(cli)}/${name}`;
    const newer = JSON.stringify({ id: 'newer', at: new Date().toISOString() });
    writeFileSync(file, newer);
    release();
    expect(await running).toBe(0);
    expect(readFileSync(file, 'utf8')).toBe(newer);
  });

  it('[cli-137] a server without message-note-id gets no note id and nothing is stored', async () => {
    const features = FEATURES.filter((feature) => feature !== 'message-note-id');
    const { stub, cli } = await rig({ board: { features } });
    await stub.addTask({ id: 'taskAAAA' });
    stub.loseAnswerOnce('add-note');
    expect(await cli.run('comment', 'taskAAAA', 'done')).toBe(1);
    expect(cli.stderr()).toContain(
      'It may have been written. Look at the thread with "rumo show taskAAAA" before you run it again.',
    );
    expect(stub.bodies('add-note')[0]).not.toHaveProperty('noteId');
    expect(existsSync(attemptsDir(cli))).toBe(false);
  });

  it('[cli-138] a try is kept as a hash, an id and a time, readable by the owner only', async () => {
    const { stub, cli } = await commented();
    stub.loseAnswerOnce('add-note');
    await cli.run('comment', '--suggest', 'ship the walrus', 'taskAAAA', 'the narwhal is ready');
    const [name, ...others] = readdirSync(attemptsDir(cli));
    expect(others).toEqual([]);
    expect(name).toMatch(/^[0-9a-f]{64}\.json$/);
    const file = `${attemptsDir(cli)}/${name}`;
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({
      id: noteIds(stub, 'add-note')[0],
      at: expect.any(String),
    });
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(statSync(attemptsDir(cli)).mode & 0o777).toBe(0o700);
  });

  it('[cli-138] removes expired and unreadable tries, and writes none on --dry-run', async () => {
    const { cli } = await commented();
    expect(await cli.run('--dry-run', 'comment', 'taskAAAA', 'done')).toBe(0);
    expect(existsSync(attemptsDir(cli))).toBe(false);
    mkdirSync(attemptsDir(cli), { recursive: true });
    const old = new Date(Date.now() - 11 * 60_000).toISOString();
    writeFileSync(`${attemptsDir(cli)}/old.json`, JSON.stringify({ id: 'x', at: old }));
    writeFileSync(`${attemptsDir(cli)}/broken.json`, '{');
    expect(await cli.run('comment', 'taskAAAA', 'done')).toBe(0);
    expect(readdirSync(attemptsDir(cli))).toEqual([]);
  });
});

describe('rumo task set and unset', () => {
  async function settled() {
    const dir = tmpDir();
    const other = tmpDir();
    const made = await rig({
      cwd: dir,
      config: `machine: test-machine\ndirs:\n  - id: ${uuid(1)}\n    path: ${dir}\n  - id: ${uuid(2)}\n    path: ${other}\n`,
    });
    made.stub.directories.set(uuid(1), {
      id: uuid(1),
      path: 'x',
      repo: null,
      projectId: DEFAULT_PROJECT,
    });
    made.stub.directories.set(uuid(2), { id: uuid(2), path: 'x', repo: null, projectId: uuid(20) });
    await made.stub.addTask({
      id: 'taskAAAA',
      status: 'todo',
      title: 'the title',
      input: 'old prompt',
    });
    return { ...made, dir, other };
  }

  it('[cli-026] prints the settings as text and as JSON', async () => {
    const { cli } = await settled();
    expect(await cli.run('task', 'taskAAAA')).toBe(0);
    expect(cli.stdout()).toContain('taskAAAA  the title');
    expect(cli.stdout()).toMatch(/priority\s+normal/);
    cli.reset();
    expect(await cli.run('task', '--json', 'taskAAAA')).toBe(0);
    expect(JSON.parse(cli.stdout())).toMatchObject({ id: 'taskAAAA', priority: 'normal' });
  });

  it('[cli-026] sets and unsets priority, model, effort, lane and auto-done', async () => {
    const { stub, cli } = await settled();
    await cli.run('task', 'taskAAAA', 'set', 'priority', 'high');
    await cli.run('task', 'taskAAAA', 'set', 'model', 'opus');
    await cli.run('task', 'taskAAAA', 'set', 'effort', 'xhigh');
    await cli.run('task', 'taskAAAA', 'set', 'lane', 'reviews');
    await cli.run('task', 'taskAAAA', 'set', 'auto-done', 'on');
    expect(stub.tasks.get('taskAAAA')).toMatchObject({
      priority: 'high',
      model: 'opus',
      effort: 'xhigh',
      requestedLane: 'reviews',
      autoDone: true,
    });
    for (const key of ['model', 'effort', 'lane', 'auto-done']) {
      expect(await cli.run('task', 'taskAAAA', 'unset', key)).toBe(0);
    }
    expect(stub.tasks.get('taskAAAA')).toMatchObject({
      model: null,
      effort: null,
      requestedLane: null,
      autoDone: false,
    });
  });

  it('[cli-164] shows the engine above the model, claude (default) for none, and carries it in JSON', async () => {
    const { stub, cli } = await settled();
    await stub.addTask({ id: 'codexAAA', status: 'todo', title: 'on codex', engine: 'codex' });
    expect(await cli.run('task', 'taskAAAA')).toBe(0);
    expect(cli.stdout()).toMatch(/engine\s+claude \(default\)\n\s+model/);
    cli.reset();
    expect(await cli.run('task', 'codexAAA')).toBe(0);
    expect(cli.stdout()).toMatch(/engine\s+codex\n\s+model/);
    cli.reset();
    expect(await cli.run('task', '--json', 'codexAAA')).toBe(0);
    expect(JSON.parse(cli.stdout())).toMatchObject({ engine: 'codex' });
    expect(stub.bodies('get-task').every((body) => body.withEngine === true)).toBe(true);
  });

  it('[cli-164] asks for no engine from a server that does not announce engines', async () => {
    const { stub, cli } = await rig({ board: { features: WITHOUT_ENGINES } });
    await stub.addTask({ id: 'taskAAAA', status: 'todo', title: 'plain' });
    expect(await cli.run('task', 'taskAAAA')).toBe(0);
    expect(cli.stdout()).toMatch(/engine\s+claude \(default\)/);
    expect(stub.bodies('get-task')[0]).not.toHaveProperty('withEngine');
  });

  it('[cli-165] sets and unsets the engine, leaves the model and effort, and says already for the engine it runs on', async () => {
    const { stub, cli } = await settled();
    stub.patch('taskAAAA', { model: 'opus', effort: 'high' });
    expect(await cli.run('task', 'taskAAAA', 'set', 'engine', 'codex')).toBe(0);
    expect(stub.bodies('configure-task')).toEqual([{ id: 'taskAAAA', engine: 'codex' }]);
    expect(stub.tasks.get('taskAAAA')).toMatchObject({
      engine: 'codex',
      model: 'opus',
      effort: 'high',
    });
    expect(cli.stdout()).toContain('taskAAAA runs on codex from its next run on');
    cli.reset();
    expect(await cli.run('task', 'taskAAAA', 'set', 'engine', 'codex')).toBe(0);
    expect(cli.stdout()).toContain('taskAAAA already runs on codex');
    expect(await cli.run('task', 'taskAAAA', 'set', 'engine', 'claude')).toBe(0);
    expect(stub.bodies('configure-task').at(-1)).toEqual({ id: 'taskAAAA', engine: 'claude' });
    cli.reset();
    expect(await cli.run('task', 'taskAAAA', 'unset', 'engine')).toBe(0);
    expect(cli.stdout()).toContain('taskAAAA already runs on claude');
    expect(stub.bodies('configure-task')).toHaveLength(2);
    stub.patch('taskAAAA', { engine: 'codex' });
    expect(await cli.run('task', 'taskAAAA', 'unset', 'engine')).toBe(0);
    expect(stub.bodies('configure-task').at(-1)).toEqual({ id: 'taskAAAA', engine: null });
  });

  it('[cli-165] refuses to change the engine of a running or waiting task and a value off the grammar', async () => {
    const { stub, cli } = await settled();
    for (const status of ['running', 'waiting'] as const) {
      stub.patch('taskAAAA', { status });
      cli.reset();
      expect(await cli.run('task', 'taskAAAA', 'set', 'engine', 'codex')).toBe(2);
      expect(cli.stderr()).toContain(
        `taskAAAA is ${status}: stop it first, then change its engine`,
      );
    }
    stub.patch('taskAAAA', { status: 'todo' });
    expect(await cli.run('task', 'taskAAAA', 'set', 'engine', 'Not An Engine')).toBe(2);
    expect(await cli.run('task', 'taskAAAA', 'set', 'engine')).toBe(2);
    expect(stub.bodies('configure-task')).toEqual([]);
  });

  it('[cli-166] refuses an engine change that drops a session unless --drop-session is given', async () => {
    const { stub, cli } = await settled();
    stub.patch('taskAAAA', { next: 'resume', sessionId: uuid(30) });
    expect(await cli.run('task', 'taskAAAA', 'set', 'engine', 'codex')).toBe(2);
    expect(cli.stderr()).toContain(
      'taskAAAA resumes its claude session; a session never moves to another engine. Add --drop-session to start fresh on codex at its next run.',
    );
    expect(stub.bodies('configure-task')).toEqual([]);
    cli.reset();
    expect(await cli.run('task', 'taskAAAA', 'set', 'engine', 'codex', '--drop-session')).toBe(0);
    expect(cli.stdout()).toContain(
      'taskAAAA runs on codex from its next run on; its session was dropped',
    );
    expect(stub.bodies('configure-task')).toEqual([{ id: 'taskAAAA', engine: 'codex' }]);
  });

  it('[cli-166] refuses every engine change on a fork, with or without a session of its own or --drop-session', async () => {
    const { stub, cli } = await settled();
    for (const own of [{}, { next: 'resume', sessionId: uuid(31) }] as const) {
      stub.patch('taskAAAA', { forkOf: 'taskBBBB', ...own });
      for (const extra of [[], ['--drop-session']]) {
        cli.reset();
        expect(await cli.run('task', 'taskAAAA', 'set', 'engine', 'codex', ...extra)).toBe(2);
        expect(cli.stderr()).toContain(
          "taskAAAA is a fork of taskBBBB: a fork runs on its parent's engine",
        );
      }
      cli.reset();
      expect(await cli.run('task', 'taskAAAA', 'set', 'engine', 'claude')).toBe(0);
      expect(cli.stdout()).toContain('taskAAAA already runs on claude');
    }
    expect(stub.bodies('configure-task')).toEqual([]);
  });

  it('[cli-166] --drop-session belongs to set and unset engine only', async () => {
    const { stub, cli } = await settled();
    expect(await cli.run('task', 'taskAAAA', 'set', 'model', 'opus', '--drop-session')).toBe(2);
    expect(cli.stderr()).toContain('--drop-session belongs to');
    expect(await cli.run('task', 'taskAAAA', '--drop-session')).toBe(2);
    expect(stub.bodies('configure-task')).toEqual([]);
  });

  it('[cli-167] set and unset engine fail with the missing-feature message and send nothing on a server without engines', async () => {
    const { stub, cli } = await rig({ board: { features: WITHOUT_ENGINES } });
    await stub.addTask({ id: 'taskAAAA', status: 'todo', title: 'plain' });
    expect(await cli.run('task', 'taskAAAA', 'set', 'engine', 'codex')).toBe(1);
    expect(cli.stderr()).toContain('lacks the feature "engines"');
    cli.reset();
    expect(await cli.run('task', 'taskAAAA', 'unset', 'engine')).toBe(1);
    expect(cli.stderr()).toContain('lacks the feature "engines"');
    expect(stub.bodies('configure-task')).toEqual([]);
  });

  it('[cli-169] set engine names an engine this machine lacks in one note line and still sends the change', async () => {
    const { stub, cli } = await settled();
    expect(await cli.run('task', 'taskAAAA', 'set', 'engine', 'codex')).toBe(0);
    expect(cli.stdout()).toContain(
      'note: this machine has no codex; the task waits for a machine that has it',
    );
    expect(stub.bodies('configure-task')).toHaveLength(1);
    cli.reset();
    expect(await cli.run('task', 'taskAAAA', 'set', 'engine', 'claude')).toBe(0);
    expect(cli.stdout()).not.toContain('note:');
  });

  it('[cli-026] says so instead of writing when nothing changes, and prints DRY on --dry-run', async () => {
    const { stub, cli } = await settled();
    await cli.run('task', 'taskAAAA', 'set', 'priority', 'normal');
    expect(cli.stdout()).toContain('already normal');
    cli.reset();
    await cli.run('--dry-run', 'task', 'taskAAAA', 'set', 'priority', 'low');
    expect(cli.stdout()).toContain('DRY configure-task');
    expect(stub.tasks.get('taskAAAA')?.priority).toBe('normal');
  });

  it('[cli-090] set icon takes ph:<name> and refuses a malformed one', async () => {
    const { stub, cli } = await settled();
    expect(await cli.run('task', 'taskAAAA', 'set', 'icon', 'ph:git-branch')).toBe(0);
    const task = stub.tasks.get('taskAAAA');
    expect(await stub.open(bindings.icon({ task: 'taskAAAA' }), task?.icon ?? '')).toBe(
      'ph:git-branch',
    );
    expect(await cli.run('task', 'taskAAAA', 'set', 'icon', 'ph:Bad')).toBe(2);
  });

  it('[cli-026] sets and unsets the icon and the labels sealed under the task', async () => {
    const { stub, cli } = await settled();
    await cli.run('task', 'taskAAAA', 'set', 'icon', '🚀');
    await cli.run('task', 'taskAAAA', 'set', 'labels', 'bug', 'needs review');
    const task = stub.tasks.get('taskAAAA');
    expect(await stub.open(bindings.icon({ task: 'taskAAAA' }), task?.icon ?? '')).toBe('🚀');
    expect(
      JSON.parse(await stub.open(bindings.labels({ task: 'taskAAAA' }), task?.labels ?? '')),
    ).toEqual(['bug', 'needs review']);
    await cli.run('task', 'taskAAAA', 'unset', 'icon');
    await cli.run('task', 'taskAAAA', 'unset', 'labels');
    expect(stub.tasks.get('taskAAAA')).toMatchObject({ icon: null, labels: null });
  });

  it('[cli-026] sets the directory to a listed one and clears it, and refuses a running task and an unlisted path', async () => {
    const { stub, cli, other } = await settled();
    expect(await cli.run('task', 'taskAAAA', 'set', 'dir', other)).toBe(2);
    expect(await cli.run('task', 'taskAAAA', 'set', 'dir')).toBe(0);
    expect(stub.tasks.get('taskAAAA')?.directoryId).toBe(uuid(1));
    expect(await cli.run('task', 'taskAAAA', 'unset', 'dir')).toBe(0);
    expect(stub.tasks.get('taskAAAA')?.directoryId).toBeNull();
    expect(await cli.run('task', 'taskAAAA', 'set', 'dir', '/nowhere/at/all')).toBe(2);
    stub.patch('taskAAAA', { status: 'running' });
    expect(await cli.run('task', 'taskAAAA', 'set', 'dir')).toBe(2);
  });

  it('[cli-026] sets the project through a listed directory of that project', async () => {
    const { stub, cli } = await settled();
    expect(await cli.run('task', 'taskAAAA', 'set', 'project', uuid(20))).toBe(0);
    expect(stub.tasks.get('taskAAAA')?.directoryId).toBe(uuid(2));
    expect(await cli.run('task', 'taskAAAA', 'set', 'project', uuid(21))).toBe(2);
    expect(await cli.run('task', 'taskAAAA', 'unset', 'project')).toBe(2);
  });

  it('[cli-026] replaces the prompt, keeps the old one in a note and takes a title', async () => {
    const { stub, cli } = await settled();
    expect(
      await cli.run(
        'task',
        'taskAAAA',
        'set',
        'prompt',
        '--title',
        'New title',
        '--file',
        tmpFile('new prompt'),
      ),
    ).toBe(0);
    const task = stub.tasks.get('taskAAAA');
    expect(await stub.open(bindings.title({ task: 'taskAAAA' }), task?.title ?? '')).toBe(
      'New title',
    );
    expect(
      await stub.open(
        bindings.input({ origin: { task: 'taskAAAA' }, creator: 'user' }),
        task?.input ?? '',
      ),
    ).toBe('new prompt');
    const previous = stub.notes.get('taskAAAA')?.[0];
    expect(previous).toMatchObject({ author: 'user', kind: 'event' });
    expect(await noteText(stub, 'taskAAAA')).toContain('old prompt');
    expect(await cli.run('task', 'taskAAAA', 'set', 'prompt', 'inline', 'words')).toBe(0);
  });

  it('[cli-026] refuses the prompt of a task a worker started, of a proposal and a stdin prompt that is empty', async () => {
    const { stub, cli } = await settled();
    stub.patch('taskAAAA', { sessionId: '11111111-1111-4111-8111-111111111111' });
    expect(await cli.run('task', 'taskAAAA', 'set', 'prompt', 'x')).toBe(2);
    stub.patch('taskAAAA', { sessionId: null, createdBy: 'agent' });
    expect(await cli.run('task', 'taskAAAA', 'set', 'prompt', 'x')).toBe(2);
    expect(await cli.run('task', 'taskAAAA', 'unset', 'prompt')).toBe(2);
  });

  it('[cli-026] refuses bad values, a flag with no prompt and any change inside a run', async () => {
    const { cli } = await settled();
    expect(await cli.run('task', 'taskAAAA', 'set', 'priority', 'soon')).toBe(2);
    expect(await cli.run('task', 'taskAAAA', 'set', 'effort', 'huge')).toBe(2);
    expect(await cli.run('task', 'taskAAAA', 'set', 'model', 'bad model')).toBe(2);
    expect(await cli.run('task', 'taskAAAA', 'set', 'auto-done', 'maybe')).toBe(2);
    expect(await cli.run('task', 'taskAAAA', 'set', 'nothing', 'x')).toBe(2);
    expect(await cli.run('task', 'taskAAAA', 'unset', 'priority')).toBe(2);
    expect(await cli.run('task', 'taskAAAA', '--title', 'x')).toBe(2);
    expect(await cli.run('task', 'taskAAAA', 'rename')).toBe(2);
    const inRun = await rig({ env: { RUMO_TASK: 'taskAAAA' } });
    await inRun.stub.addTask({ id: 'taskAAAA', status: 'running' });
    expect(await inRun.cli.run('task', 'taskAAAA', 'set', 'priority', 'high')).toBe(2);
    expect(await inRun.cli.run('task', 'taskAAAA')).toBe(0);
  });
});

describe('rumo delay', () => {
  it('[cli-027] delays a Todo task with --in and --at and makes it due with --now', async () => {
    const { stub, cli } = await rig();
    await stub.addTask({ id: 'taskAAAA', status: 'todo' });
    expect(await cli.run('delay', 'taskAAAA', '--in', '2h')).toBe(0);
    const start = new Date(stub.tasks.get('taskAAAA')?.notBefore ?? 0).getTime() - Date.now();
    expect(start).toBeGreaterThan(119 * 60_000);
    const at = new Date(Date.now() + 3 * 3_600_000).toISOString();
    expect(await cli.run('delay', 'taskAAAA', '--at', at)).toBe(0);
    expect(stub.tasks.get('taskAAAA')?.notBefore).toBe(at);
    expect(await cli.run('delay', 'taskAAAA', '--now')).toBe(0);
    expect(stub.tasks.get('taskAAAA')?.notBefore).toBeNull();
    expect(cli.stdout()).toContain('taskAAAA is due now');
  });

  it('[cli-027] needs exactly one of the three and a task in Todo', async () => {
    const { stub, cli } = await rig();
    await stub.addTask({ id: 'taskAAAA', status: 'backlog' });
    expect(await cli.run('delay', 'taskAAAA')).toBe(2);
    expect(await cli.run('delay', 'taskAAAA', '--in', '1h', '--now')).toBe(2);
    expect(await cli.run('delay', 'taskAAAA', '--at', '2001-01-01')).toBe(2);
    expect(await cli.run('delay', 'taskAAAA', '--in', '1h')).toBe(1);
    expect(stub.tasks.get('taskAAAA')?.notBefore).toBeNull();
  });
});
