import type { MachineState } from '@rumo/contract';

import type { WorkerStop } from '../machines/worker-stop.js';

export type RunsOnValue = {
  readonly machine: string;
  readonly directoryId: string;
} | null;

export interface RunsOnMachine {
  readonly name: string;
  readonly lastSeenAt: number | null;
  readonly clientStatus: MachineState;
  readonly clientVersion: string | null;
  readonly stopped?: WorkerStop;
}

export interface RunsOnDirectory {
  readonly id: string;
  readonly path: string;
  readonly lastUsedAt?: string | null;
}

export type MachineDirectories =
  | { readonly status: 'loading' }
  | { readonly status: 'failed' }
  | { readonly status: 'ready'; readonly directories: readonly RunsOnDirectory[] };

export interface RunsOnGroup {
  readonly machine: string;
  readonly lastSeenAt: number | null;
  readonly online: boolean | null;
  readonly listing: MachineDirectories;
  readonly refused?: string;
  readonly stopped?: WorkerStop;
}

const stopOf = (from: { readonly stopped?: WorkerStop }): { readonly stopped?: WorkerStop } =>
  from.stopped === undefined ? {} : { stopped: from.stopped };

export function refusalOf(
  machine: Pick<RunsOnMachine, 'name' | 'clientStatus' | 'clientVersion'>,
  versionToInstall: string | null,
): string | undefined {
  if (machine.clientStatus !== 'incompatible') return undefined;
  const refused =
    machine.clientVersion === null
      ? "This server no longer accepts this machine's CLI."
      : `This server no longer accepts CLI ${machine.clientVersion}.`;
  const fix =
    versionToInstall === null
      ? `Update the CLI on ${machine.name}.`
      : `Install ${versionToInstall} on ${machine.name}.`;
  return `${refused} ${fix}`;
}

export const isOnline = (
  lastSeenAt: number | null,
  onlineWithinSeconds: number,
  now: number,
): boolean => lastSeenAt !== null && now - lastSeenAt <= onlineWithinSeconds * 1000;

const onlineRank = (online: boolean | null): number => (online === true ? 0 : 1);

export function groupsOf(
  machines: readonly RunsOnMachine[],
  listings: ReadonlyMap<string, MachineDirectories>,
  onlineWithinSeconds: number | null,
  now: number,
  versionToInstall: string | null = null,
): readonly RunsOnGroup[] {
  const groups: RunsOnGroup[] = [];
  for (const machine of machines) {
    const listing = listings.get(machine.name) ?? { status: 'loading' as const };
    if (listing.status === 'ready' && listing.directories.length === 0) continue;
    const refused = refusalOf(machine, versionToInstall);
    const answering =
      onlineWithinSeconds === null ? null : isOnline(machine.lastSeenAt, onlineWithinSeconds, now);
    groups.push({
      ...(refused === undefined ? {} : { refused }),
      ...stopOf(machine),
      machine: machine.name,
      lastSeenAt: machine.lastSeenAt,
      online: machine.stopped === undefined ? answering : false,
      listing:
        listing.status === 'ready'
          ? {
              status: 'ready',
              directories: [...listing.directories].sort((a, b) => a.path.localeCompare(b.path)),
            }
          : listing,
    });
  }
  return groups.sort(
    (a, b) => onlineRank(a.online) - onlineRank(b.online) || a.machine.localeCompare(b.machine),
  );
}

export function directoryOf(
  groups: readonly RunsOnGroup[],
  value: RunsOnValue,
): { readonly group: RunsOnGroup; readonly directory: RunsOnDirectory } | null {
  if (value === null) return null;
  const group = groups.find((candidate) => candidate.machine === value.machine);
  if (group === undefined || group.listing.status !== 'ready') return null;
  const directory = group.listing.directories.find(
    (candidate) => candidate.id === value.directoryId,
  );
  return directory === undefined ? null : { group, directory };
}

export function resolveRunsOn(
  stored: RunsOnValue,
  groups: readonly RunsOnGroup[],
  loaded: boolean,
): RunsOnValue {
  if (stored === null || !loaded) return stored;
  const group = groups.find((candidate) => candidate.machine === stored.machine);
  if (group?.refused !== undefined) return null;
  if (group?.listing.status === 'failed') return stored;
  return directoryOf(groups, stored) === null ? null : stored;
}

export type Consequence =
  | { readonly kind: 'any' }
  | { readonly kind: 'pinned'; readonly machine: string; readonly path: string }
  | {
      readonly kind: 'pinned-offline';
      readonly machine: string;
      readonly path: string;
      readonly lastSeenAt: number | null;
      readonly stopped?: WorkerStop;
    }
  | { readonly kind: 'pinned-refused'; readonly sentence: string }
  | { readonly kind: 'any-refused'; readonly sentence: string }
  | { readonly kind: 'no-machine' }
  | { readonly kind: 'machines-failed' }
  | { readonly kind: 'no-directory' }
  | { readonly kind: 'any-untakeable' };

export type OfflineConsequence =
  | {
      readonly kind: 'holder-offline';
      readonly machine: string;
      readonly lastSeenAt: number | null;
      readonly stopped?: WorkerStop;
    }
  | { readonly kind: 'none-connected' };

export type PlaceBlock = 'no-machine' | 'no-directory' | 'any-refused' | 'any-untakeable';

export const hasDirectory = (groups: readonly RunsOnGroup[]): boolean => groups.length > 0;

export const anyMachineCanTake = (groups: readonly RunsOnGroup[]): boolean =>
  groups.some(
    (group) =>
      group.refused === undefined &&
      (group.listing.status !== 'ready' ||
        group.listing.directories.length === 1 ||
        group.listing.directories.some((directory) => directory.lastUsedAt != null)),
  );

export const allRefused = (groups: readonly RunsOnGroup[]): string | undefined =>
  groups.every((group) => group.refused !== undefined) ? groups[0]?.refused : undefined;

export const isConnected = (
  machines: readonly RunsOnMachine[],
  onlineWithinSeconds: number | null,
  now: number,
): boolean =>
  onlineWithinSeconds !== null &&
  machines.some(
    (machine) =>
      machine.clientStatus !== 'incompatible' &&
      machine.stopped === undefined &&
      isOnline(machine.lastSeenAt, onlineWithinSeconds, now),
  );

export function offlineConsequence(
  groups: readonly RunsOnGroup[],
  connected: boolean,
): OfflineConsequence | null {
  const able = groups.filter((group) => group.refused === undefined);
  const [holder] = able;
  if (holder === undefined || able.some((group) => group.online !== false)) return null;
  if (able.some((group) => group.listing.status !== 'ready')) return null;
  return connected
    ? {
        kind: 'holder-offline',
        machine: holder.machine,
        lastSeenAt: holder.lastSeenAt,
        ...stopOf(holder),
      }
    : { kind: 'none-connected' };
}

export function placeBlock(
  facts: {
    readonly state: RunsOnState;
    readonly loaded: boolean;
    readonly hasDirectory: boolean;
    readonly anyMachineCanTake: boolean;
    readonly allRefused: string | undefined;
  },
  value: RunsOnValue,
): PlaceBlock | null {
  if (facts.state === 'no-machine') return 'no-machine';
  if (facts.state !== 'ready' || !facts.loaded) return null;
  if (!facts.hasDirectory) return 'no-directory';
  if (value === null && facts.allRefused !== undefined) return 'any-refused';
  if (value === null && !facts.anyMachineCanTake) return 'any-untakeable';
  return null;
}

export type RunsOnState = 'unsupported' | 'loading' | 'no-machine' | 'ready' | 'machines-failed';

export function consequenceOf(
  state: RunsOnState,
  value: RunsOnValue,
  groups: readonly RunsOnGroup[],
  unlisted?: { readonly path: string; readonly refused?: string | undefined },
  block: PlaceBlock | null = null,
): Consequence {
  if (state === 'no-machine') return { kind: 'no-machine' };
  if (state === 'machines-failed') return { kind: 'machines-failed' };
  const refusedEverywhere = block === 'any-refused' ? allRefused(groups) : undefined;
  if (refusedEverywhere !== undefined) {
    return { kind: 'any-refused', sentence: refusedEverywhere };
  }
  if (block !== null && block !== 'any-refused') return { kind: block };
  const found = directoryOf(groups, value);
  if (found === null && value !== null && unlisted !== undefined) {
    if (unlisted.refused !== undefined) {
      return { kind: 'pinned-refused', sentence: unlisted.refused };
    }
    const group = groups.find((candidate) => candidate.machine === value.machine);
    return group?.online === false
      ? {
          kind: 'pinned-offline',
          machine: value.machine,
          path: unlisted.path,
          lastSeenAt: group.lastSeenAt,
          ...stopOf(group),
        }
      : { kind: 'pinned', machine: value.machine, path: unlisted.path };
  }
  if (found === null) return { kind: 'any' };
  const { group, directory } = found;
  if (group.refused !== undefined) return { kind: 'pinned-refused', sentence: group.refused };
  return group.online === false
    ? {
        kind: 'pinned-offline',
        machine: group.machine,
        path: directory.path,
        lastSeenAt: group.lastSeenAt,
        ...stopOf(group),
      }
    : { kind: 'pinned', machine: group.machine, path: directory.path };
}

const withoutRoot = (path: string): string => path.replace(/^(~\/|\/)/, '');

export function typeaheadMatch(paths: readonly string[], typed: string): number | null {
  const wanted = typed.toLowerCase();
  if (wanted === '') return null;
  const index = paths.findIndex(
    (path) =>
      path.toLowerCase().startsWith(wanted) || withoutRoot(path).toLowerCase().startsWith(wanted),
  );
  return index === -1 ? null : index;
}

export function splitPath(path: string): { readonly head: string; readonly tail: string } {
  const at = path.lastIndexOf('/', path.length - 2);
  return at === -1 ? { head: '', tail: path } : { head: path.slice(0, at), tail: path.slice(at) };
}
