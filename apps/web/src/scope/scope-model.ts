import { countNav, NO_COUNTS, type NavCounts } from '../components/nav-counts.js';
import type { EpicEntry } from '../epics/fetch-epics.js';
import type { ProjectEntry } from '../projects/fetch-projects.js';
import { countByProject } from '../projects/project-counts.js';
import type { BoardCard } from '../tasks/card-model.js';

export const SCOPE_LABEL = 'Scope';
export const ALL_SERVERS_LABEL = 'All servers';
export const ALL_PROJECTS_LABEL = 'All projects';
export const SOME_PROJECTS_LABEL = 'Some projects';
export const ALL_EPICS_LABEL = 'All epics';
export const NO_PROJECT_NOTE = 'Choose a project to see its epics.';

export type ServerLink = 'online' | 'silent' | 'other';

export interface ScopeServer {
  readonly id: string;
  readonly name: string;
  readonly link: ServerLink;
  readonly cards: readonly BoardCard[] | undefined;
  readonly seenKnown: boolean;
}

export interface ServerRow {
  readonly id: string | null;
  readonly label: string;
  readonly current: boolean;
  readonly link: ServerLink | null;
  readonly counts: NavCounts;
}

const serverCounts = (server: ScopeServer): NavCounts =>
  server.link === 'silent' ? NO_COUNTS : countNav(server.cards, null, server.seenKnown);

const sum = (all: NavCounts, one: NavCounts): NavCounts => ({
  needsMe: all.needsMe + one.needsMe,
  proposals: all.proposals + one.proposals,
});

export const serverRow = (server: ScopeServer, selection: string | null): ServerRow => ({
  id: server.id,
  label: server.name,
  current: server.id === selection,
  link: server.link,
  counts: serverCounts(server),
});

export function serverRows(
  servers: readonly ScopeServer[],
  selection: string | null,
): readonly ServerRow[] {
  if (servers.length < 2) return [];
  const rows = servers.map((server) => serverRow(server, selection));
  const all = {
    id: null,
    label: ALL_SERVERS_LABEL,
    current: selection === null,
    link: null,
    counts: rows.map((row) => row.counts).reduce(sum, NO_COUNTS),
  };
  return [all, ...rows];
}

export interface ProjectRow {
  readonly id: string | null;
  readonly label: string;
  readonly icon: string | null;
  readonly current: boolean;
  readonly open: number;
  readonly counts: NavCounts;
}

export function projectRows(input: {
  readonly projects: readonly ProjectEntry[];
  readonly cards: readonly BoardCard[] | undefined;
  readonly seenKnown: boolean;
  readonly projectId: string | null;
}): readonly ProjectRow[] {
  const { projects, cards, seenKnown, projectId } = input;
  const open = countByProject(cards);
  const all: ProjectRow = {
    id: null,
    label: ALL_PROJECTS_LABEL,
    icon: null,
    current: projectId === null,
    open: cards?.length ?? 0,
    counts: countNav(cards, null, seenKnown),
  };
  const live = projects
    .filter((project) => !project.archived)
    .map((project) => ({
      id: project.id,
      label: project.label,
      icon: project.icon,
      current: project.id === projectId,
      open: open.get(project.id) ?? 0,
      counts: countNav(cards, project.id, seenKnown),
    }));
  return [all, ...live];
}

export interface EpicRow {
  readonly id: string | null;
  readonly epic: EpicEntry | undefined;
  readonly label: string;
  readonly current: boolean;
  readonly open: number | null;
  readonly counts: NavCounts;
}

export interface EpicColumn {
  readonly note: string | null;
  readonly open: readonly EpicRow[];
  readonly closed: readonly EpicRow[];
}

export function epicColumn(input: {
  readonly projectId: string | null;
  readonly epics: readonly EpicEntry[];
  readonly cards: readonly BoardCard[] | undefined;
  readonly seenKnown: boolean;
  readonly epicId: string | null;
}): EpicColumn {
  const { projectId, epics, cards, seenKnown, epicId } = input;
  if (projectId === null) return { note: NO_PROJECT_NOTE, open: [], closed: [] };
  const inProject = epics.filter((epic) => epic.projectId === projectId);
  const row = (epic: EpicEntry): EpicRow => ({
    id: epic.id,
    epic,
    label: epic.label,
    current: epic.id === epicId,
    open: epic.closed
      ? null
      : (cards ?? []).filter(({ task }) => task.projectId === projectId && task.epicId === epic.id)
          .length,
    counts: epic.closed ? NO_COUNTS : countNav(cards, projectId, seenKnown, epic.id),
  });
  const all: EpicRow = {
    id: null,
    epic: undefined,
    label: ALL_EPICS_LABEL,
    current: !inProject.some((epic) => epic.id === epicId),
    open: null,
    counts: NO_COUNTS,
  };
  return {
    note: null,
    open: [all, ...inProject.filter((epic) => !epic.closed).map(row)],
    closed: inProject.filter((epic) => epic.closed).map(row),
  };
}

export function scopeParts(input: {
  readonly server: string | null;
  readonly project: string | null;
  readonly epic: string | null;
}): readonly string[] {
  const { server, project, epic } = input;
  return [
    ...(server === null ? [] : [server]),
    project ?? ALL_PROJECTS_LABEL,
    ...(epic === null ? [] : [epic]),
  ];
}
