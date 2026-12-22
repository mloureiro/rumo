import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { CONTRACT, MIN_CLIENT, MIN_SERVER } from '@rumo/contract';

import { createBoard } from '../harness/board.ts';
import { runProcess } from '../harness/run.ts';
import { parseApiLevel, parseCliLevel, parseWebLevel } from './levels.ts';
import {
  MATRIX_CELLS,
  decideCell,
  describeOutcome,
  noPairFailsRun,
  noPairMessage,
  olderParts,
  refusalEnvironment,
  resolvePeer,
  summarizeMatrix,
  type CellDecision,
  type CellOutcome,
  type CellReport,
  type HeadLevels,
  type MatrixPart,
  type PeerLevel,
  type PeerResolution,
} from './plan.ts';

const E2E_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const REPO_ROOT = path.resolve(E2E_ROOT, '..');

const PART_DIRECTORY: Record<MatrixPart, string> = {
  api: 'apps/api',
  cli: 'apps/cli',
  web: 'apps/web',
};

const BUILT_ENTRY: Record<MatrixPart, { variable: string; entry: string }> = {
  api: { variable: 'RUMO_API_BIN', entry: 'apps/api/dist/main.js' },
  cli: { variable: 'RUMO_CLI_BIN', entry: 'apps/cli/dist/rumo' },
  web: { variable: 'RUMO_WEB_ROOT', entry: 'apps/web/dist' },
};

function run(command: string, args: readonly string[], cwd: string, env: NodeJS.ProcessEnv) {
  const result = spawnSync(command, [...args], { cwd, env, encoding: 'utf8', stdio: 'inherit' });
  return result.status ?? 1;
}

function capture(command: string, args: readonly string[], cwd: string): string {
  const result = spawnSync(command, [...args], { cwd, encoding: 'utf8' });
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} failed: ${result.stderr.trim()}`);
  }
  return result.stdout;
}

export function readHead(root: string = REPO_ROOT): HeadLevels {
  const version = (part: MatrixPart): string =>
    JSON.parse(readFileSync(path.join(root, PART_DIRECTORY[part], 'package.json'), 'utf8')).version;
  return {
    contract: CONTRACT,
    minClient: MIN_CLIENT,
    minServer: MIN_SERVER,
    versions: { api: version('api'), cli: version('cli'), web: version('web') },
  };
}

export function resolveTag(part: MatrixPart): string | null {
  const script = path.join(REPO_ROOT, 'tools', 'repo', 'src', 'n-minus-one.ts');
  const answer = JSON.parse(capture(process.execPath, [script, part], REPO_ROOT)) as {
    tag: string | null;
  };
  return answer.tag;
}

interface BuiltPeer {
  readonly part: MatrixPart;
  readonly ref: string;
  readonly directory: string;
  readonly env: Record<string, string>;
  readonly level: PeerLevel;
}

function buildPeer(part: MatrixPart, ref: string, scratch: string): Omit<BuiltPeer, 'level'> {
  const directory = path.join(scratch, part);
  capture('git', ['worktree', 'add', '--detach', directory, ref], REPO_ROOT);
  const filter = `{${PART_DIRECTORY[part]}}...`;
  const steps: string[][] = [
    ['install', '--frozen-lockfile', '--filter', filter],
    ['--filter', filter, '--if-present', 'run', 'build'],
  ];
  for (const step of steps) {
    if (run('pnpm', step, directory, process.env) !== 0) {
      throw new Error(`${ref}: pnpm ${step.join(' ')} failed`);
    }
  }
  const { variable, entry } = BUILT_ENTRY[part];
  return { part, ref, directory, env: { [variable]: path.join(directory, entry) } };
}

async function readPeerLevel(part: MatrixPart, env: Record<string, string>): Promise<PeerLevel> {
  if (part === 'web') {
    const root = env.RUMO_WEB_ROOT as string;
    return parseWebLevel(JSON.parse(readFileSync(path.join(root, 'version.json'), 'utf8')));
  }
  if (part === 'cli') {
    const home = mkdtempSync(path.join(os.tmpdir(), 'matrix-cli-'));
    try {
      const result = await runProcess(env.RUMO_CLI_BIN as string, ['version', '--json'], {
        env: { HOME: home, PATH: process.env.PATH ?? '' },
      });
      if (result.code !== 0) throw new Error(`rumo version --json exited ${result.code}`);
      return parseCliLevel(JSON.parse(result.stdout));
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  }
  const previous = process.env.RUMO_API_BIN;
  process.env.RUMO_API_BIN = env.RUMO_API_BIN as string;
  try {
    const board = await createBoard({
      parts: ['api'],
      features: [],
      auth: 'no-login',
      database: 'pglite',
      label: 'matrix-n-1',
    });
    try {
      const response = await fetch(`${board.url}/api/version`);
      return parseApiLevel(await response.json());
    } finally {
      await board.stop();
    }
  } finally {
    if (previous === undefined) delete process.env.RUMO_API_BIN;
    else process.env.RUMO_API_BIN = previous;
  }
}

function ratchet(runner: string, args: readonly string[], env: NodeJS.ProcessEnv): number {
  const command = ['src/ratchet/cli.ts', runner, ...(args.length > 0 ? ['--', ...args] : [])];
  return run(process.execPath, command, E2E_ROOT, env);
}

function runCell(
  decision: Exclude<CellDecision, { kind: 'no-n-1' }>,
  built: BuiltPeer,
  head: HeadLevels,
  peerLabel: string,
): CellOutcome {
  console.log(
    `matrix cell ${decision.cell.id}: ${decision.kind} (${peerLabel}) - ${decision.message}`,
  );
  const base = { ...process.env, ...built.env, E2E_MATRIX_CELL: decision.cell.id };
  if (decision.kind === 'refusal') {
    const env = { ...base, ...refusalEnvironment(decision, built.level, head) };
    return { kind: 'refusal', passed: ratchet('vitest', [], env) === 0 };
  }
  const blackbox = ratchet('vitest', ['-t', '@matrix'], base);
  const browser = ratchet(
    'playwright',
    ['--project', 'chromium-desktop', '--grep', '@matrix'],
    base,
  );
  return { kind: 'compared', passed: blackbox === 0 && browser === 0 };
}

function readMergeBase(): string | null {
  const result = spawnSync('git', ['merge-base', 'origin/main', 'HEAD'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  });
  return result.status === 0 ? result.stdout.trim() : null;
}

function reportAnnotations(reports: readonly CellReport[]): string[] {
  const lines: string[] = [];
  for (const { cell, outcome, peer } of reports) {
    if (outcome.kind === 'no-pair') {
      const level = noPairFailsRun(outcome.reason) ? 'error' : 'warning';
      lines.push(
        `::${level} title=compatibility matrix::${cell.id}: ${noPairMessage(cell.older, outcome.reason)}`,
      );
    } else if (!outcome.passed) {
      lines.push(`::error title=compatibility matrix::${cell.id} failed against ${peer}`);
    }
  }
  return lines;
}

function stepSummary(reports: readonly CellReport[], lines: readonly string[]): string {
  const rows = reports.map(
    (report) => `| ${report.cell.id} | ${report.peer ?? '-'} | ${describeOutcome(report)} |`,
  );
  return [
    '### Compatibility matrix',
    '',
    '| Cell | N-1 | Result |',
    '| --- | --- | --- |',
    ...rows,
    '',
    lines[lines.length - 1],
    '',
  ].join('\n');
}

export async function main(): Promise<number> {
  const head = readHead();
  const headCommit = capture('git', ['rev-parse', 'HEAD'], REPO_ROOT).trim();
  const mergeBase = readMergeBase();
  const resolutions = new Map<MatrixPart, PeerResolution>();
  for (const part of olderParts()) {
    const resolution = resolvePeer(resolveTag(part), mergeBase, headCommit);
    resolutions.set(part, resolution);
    if (resolution.kind === 'none') {
      console.log(noPairMessage(part, resolution.reason));
    } else if (resolution.peer.source === 'release') {
      console.log(`N-1 of ${part}: ${resolution.peer.label}`);
    } else {
      console.log(
        `N-1 of ${part}: ${resolution.peer.label} (no release below ${head.versions[part]})`,
      );
    }
  }

  const scratch = mkdtempSync(path.join(os.tmpdir(), 'rumo-matrix-'));
  const peers = new Map<MatrixPart, BuiltPeer>();
  const reports: CellReport[] = [];
  try {
    for (const cell of MATRIX_CELLS) {
      const resolution = resolutions.get(cell.older) as PeerResolution;
      if (resolution.kind === 'none') {
        reports.push({
          cell,
          peer: null,
          outcome: { kind: 'no-pair', reason: resolution.reason },
        });
        continue;
      }
      let peer = peers.get(cell.older);
      if (peer === undefined) {
        const built = buildPeer(cell.older, resolution.peer.ref, scratch);
        peer = { ...built, level: await readPeerLevel(cell.older, built.env) };
        peers.set(cell.older, peer);
      }
      const decision = decideCell(cell, resolution.peer.ref, peer.level, head);
      if (decision.kind === 'no-n-1') {
        throw new Error(
          `${cell.id}: ${resolution.peer.label} is built but the cell was planned with no N-1`,
        );
      }
      reports.push({
        cell,
        peer: resolution.peer.label,
        outcome: runCell(decision, peer, head, resolution.peer.label),
      });
    }
  } finally {
    for (const peer of peers.values()) {
      spawnSync('git', ['worktree', 'remove', '--force', peer.directory], { cwd: REPO_ROOT });
    }
    rmSync(scratch, { recursive: true, force: true });
  }

  const lines = summarizeMatrix(reports);
  for (const line of lines) console.log(line);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, stepSummary(reports, lines));
  }
  if (process.env.GITHUB_ACTIONS === 'true') {
    for (const line of reportAnnotations(reports)) console.log(line);
  }
  const failed = reports.some(({ outcome }) =>
    outcome.kind === 'no-pair' ? noPairFailsRun(outcome.reason) : !outcome.passed,
  );
  return failed ? 1 : 0;
}

if (
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    },
  );
}
