export type RunsOnValue = {
  readonly machine: string;
  readonly directoryId: string;
} | null;

export interface RunsOnMachine {
  readonly name: string;
  readonly lastSeenAt: number | null;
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
): readonly RunsOnGroup[] {
  const groups: RunsOnGroup[] = [];
  for (const machine of machines) {
    const listing = listings.get(machine.name) ?? { status: 'loading' as const };
    if (listing.status === 'ready' && listing.directories.length === 0) continue;
    groups.push({
      machine: machine.name,
      lastSeenAt: machine.lastSeenAt,
      online:
        onlineWithinSeconds === null
          ? null
          : isOnline(machine.lastSeenAt, onlineWithinSeconds, now),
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
    }
  | { readonly kind: 'no-machine' }
  | { readonly kind: 'machines-failed' }
  | { readonly kind: 'no-directory' }
  | { readonly kind: 'any-untakeable' };

export type PlaceBlock = 'no-machine' | 'no-directory' | 'any-untakeable';

export const hasDirectory = (groups: readonly RunsOnGroup[]): boolean => groups.length > 0;

export const anyMachineCanTake = (groups: readonly RunsOnGroup[]): boolean =>
  groups.some(
    (group) =>
      group.listing.status !== 'ready' ||
      group.listing.directories.length === 1 ||
      group.listing.directories.some((directory) => directory.lastUsedAt != null),
  );

export function placeBlock(
  facts: {
    readonly state: RunsOnState;
    readonly loaded: boolean;
    readonly hasDirectory: boolean;
    readonly anyMachineCanTake: boolean;
  },
  value: RunsOnValue,
): PlaceBlock | null {
  if (facts.state === 'no-machine') return 'no-machine';
  if (facts.state !== 'ready' || !facts.loaded) return null;
  if (!facts.hasDirectory) return 'no-directory';
  if (value === null && !facts.anyMachineCanTake) return 'any-untakeable';
  return null;
}

export type RunsOnState = 'unsupported' | 'loading' | 'no-machine' | 'ready' | 'machines-failed';

export function consequenceOf(
  state: RunsOnState,
  value: RunsOnValue,
  groups: readonly RunsOnGroup[],
  unlistedPath?: string,
  block: PlaceBlock | null = null,
): Consequence {
  if (state === 'no-machine') return { kind: 'no-machine' };
  if (state === 'machines-failed') return { kind: 'machines-failed' };
  if (block !== null) return { kind: block };
  const found = directoryOf(groups, value);
  if (found === null && value !== null && unlistedPath !== undefined) {
    const group = groups.find((candidate) => candidate.machine === value.machine);
    return group?.online === false
      ? {
          kind: 'pinned-offline',
          machine: value.machine,
          path: unlistedPath,
          lastSeenAt: group.lastSeenAt,
        }
      : { kind: 'pinned', machine: value.machine, path: unlistedPath };
  }
  if (found === null) return { kind: 'any' };
  const { group, directory } = found;
  return group.online === false
    ? {
        kind: 'pinned-offline',
        machine: group.machine,
        path: directory.path,
        lastSeenAt: group.lastSeenAt,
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
