import { usePage } from '../../pages/index.js';
import {
  PROJECT_DIRECTORIES,
  useDeclaredDirectories,
  type DeclaredDirectory,
} from '../../projects/declared-directories.js';

export interface CandidateGroup {
  readonly machine: string;
  readonly folders: readonly DeclaredDirectory[];
  readonly failed: boolean;
}

export interface ProjectDirectoryData {
  readonly offered: boolean;
  readonly showLastUsed: boolean;
  readonly directories: readonly DeclaredDirectory[] | undefined;
  readonly candidates: readonly CandidateGroup[];
  readonly failed: boolean;
  retry(): Promise<unknown>;
}

export function useProjectDirectories(
  projectId: string,
  machines: readonly string[] | undefined,
): ProjectDirectoryData {
  const page = usePage();
  const declared = useDeclaredDirectories(machines);
  const candidates = declared.machines
    .map((entry): CandidateGroup => ({
      machine: entry.machine,
      folders: (entry.directories ?? []).filter((folder) => folder.projectId !== projectId),
      failed: entry.failed,
    }))
    .filter((group) => group.folders.length > 0 || group.failed);
  return {
    offered: page?.features.includes('directories') === true,
    showLastUsed: page?.features.includes(PROJECT_DIRECTORIES) === true,
    directories: declared.settled
      ? declared.directories.filter((folder) => folder.projectId === projectId)
      : undefined,
    candidates,
    failed: declared.failed,
    retry: declared.retry,
  };
}
