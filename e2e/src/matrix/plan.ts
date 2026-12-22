import { compat, type ClientKind, type CompatKind } from '@rumo/contract';

export type MatrixPart = 'api' | 'cli' | 'web';

export interface MatrixCell {
  readonly id: string;
  readonly older: MatrixPart;
  readonly client: ClientKind;
}

export const MATRIX_CELLS: readonly MatrixCell[] = [
  { id: 'api-n/cli-n-1', older: 'cli', client: 'cli' },
  { id: 'api-n/web-n-1', older: 'web', client: 'web' },
  { id: 'api-n-1/cli-n', older: 'api', client: 'cli' },
  { id: 'api-n-1/web-n', older: 'api', client: 'web' },
];

export interface HeadLevels {
  readonly contract: number;
  readonly minClient: Readonly<Record<ClientKind, number>>;
  readonly minServer: number;
  readonly versions: Readonly<Record<MatrixPart, string>>;
}

export interface PeerLevel {
  readonly version: string;
  readonly contract: number;
  readonly minClient?: Readonly<Record<ClientKind, number>>;
  readonly minServer?: number;
}

export type CellDecision =
  | { readonly kind: 'no-n-1'; readonly cell: MatrixCell; readonly message: string }
  | {
      readonly kind: 'run';
      readonly cell: MatrixCell;
      readonly tag: string;
      readonly message: string;
    }
  | {
      readonly kind: 'refusal';
      readonly cell: MatrixCell;
      readonly tag: string;
      readonly message: string;
      readonly reason: Exclude<CompatKind, 'compatible'>;
    };

export function noN1Message(part: MatrixPart): string {
  return `no N-1 for ${part}`;
}

export type NoPairReason = 'head-on-main' | 'no-base';

export interface Peer {
  readonly source: 'release' | 'base';
  readonly ref: string;
  readonly label: string;
}

export type PeerResolution =
  | { readonly kind: 'peer'; readonly peer: Peer }
  | { readonly kind: 'none'; readonly reason: NoPairReason };

export type CellOutcome =
  | { readonly kind: 'compared'; readonly passed: boolean }
  | { readonly kind: 'refusal'; readonly passed: boolean }
  | { readonly kind: 'no-pair'; readonly reason: NoPairReason };

export interface CellReport {
  readonly cell: MatrixCell;
  readonly peer: string | null;
  readonly outcome: CellOutcome;
}

const BASE_LABEL_LENGTH = 7;

export function resolvePeer(
  tag: string | null,
  mergeBase: string | null,
  head: string,
): PeerResolution {
  if (tag !== null) return { kind: 'peer', peer: { source: 'release', ref: tag, label: tag } };
  if (mergeBase !== null && mergeBase !== head) {
    return {
      kind: 'peer',
      peer: {
        source: 'base',
        ref: mergeBase,
        label: `main@${mergeBase.slice(0, BASE_LABEL_LENGTH)}`,
      },
    };
  }
  if (mergeBase === head) return { kind: 'none', reason: 'head-on-main' };
  return { kind: 'none', reason: 'no-base' };
}

export function noPairFailsRun(reason: NoPairReason): boolean {
  return reason === 'no-base';
}

export function noPairMessage(part: MatrixPart, reason: NoPairReason): string {
  if (reason === 'head-on-main') {
    return `${part} has no release below its version and HEAD is already on main, so it has no N-1`;
  }
  return `${part} has no N-1: the commit where this branch left origin/main was not found, and the checkout needs its full history`;
}

export function describeOutcome(report: CellReport): string {
  const { outcome, peer } = report;
  if (outcome.kind === 'no-pair') return `no pair (${outcome.reason})`;
  const verdict = outcome.passed ? 'passed' : 'failed';
  return outcome.kind === 'refusal'
    ? `refusal asserted against ${peer}, ${verdict}`
    : `compared against ${peer}, ${verdict}`;
}

export function summarizeMatrix(reports: readonly CellReport[]): string[] {
  const compared = reports.filter((report) => report.outcome.kind !== 'no-pair').length;
  return [
    ...reports.map((report) => `${report.cell.id}: ${describeOutcome(report)}`),
    `compatibility matrix: ${compared} of ${MATRIX_CELLS.length} cells compared`,
  ];
}

export function olderParts(): MatrixPart[] {
  return [...new Set(MATRIX_CELLS.map((cell) => cell.older))];
}

export function decideCell(
  cell: MatrixCell,
  tag: string | null,
  level: PeerLevel | null,
  head: HeadLevels,
): CellDecision {
  if (tag === null) return { kind: 'no-n-1', cell, message: noN1Message(cell.older) };
  if (level === null)
    throw new Error(`${cell.id}: ${tag} is built but its contract level is unknown`);
  const server =
    cell.older === 'api'
      ? { version: level.version, contract: level.contract, minClient: level.minClient }
      : {
          version: head.versions.api,
          contract: head.contract,
          minClient: head.minClient,
        };
  const client =
    cell.older === 'api'
      ? {
          version: head.versions[cell.client],
          contract: head.contract,
          minServer: head.minServer,
        }
      : { version: level.version, contract: level.contract, minServer: level.minServer };
  if (server.minClient === undefined) {
    throw new Error(`${cell.id}: ${tag} did not report the minimum client levels it accepts`);
  }
  const result = compat(
    {
      role: 'client',
      kind: cell.client,
      version: client.version,
      contract: client.contract,
      ...(client.minServer === undefined ? {} : { minServer: client.minServer }),
    },
    {
      role: 'server',
      version: server.version,
      contract: server.contract,
      minClient: server.minClient,
      features: [],
    },
  );
  if (result.kind === 'compatible') {
    return { kind: 'run', cell, tag, message: result.message };
  }
  return { kind: 'refusal', cell, tag, message: result.message, reason: result.kind };
}

export function refusalEnvironment(
  decision: Extract<CellDecision, { kind: 'refusal' }>,
  level: PeerLevel,
  head: HeadLevels,
): Record<string, string> {
  const { cell } = decision;
  return {
    E2E_MATRIX_CELL: cell.id,
    E2E_MATRIX_EXPECT: 'refusal',
    E2E_MATRIX_REFUSAL: decision.reason,
    E2E_MATRIX_PEER_VERSION: level.version,
    E2E_MATRIX_PEER_CONTRACT: String(level.contract),
    E2E_MATRIX_HEAD_VERSION: head.versions[cell.older === 'api' ? cell.client : 'api'],
  };
}
