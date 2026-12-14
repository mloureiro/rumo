import { prefixedStore } from './key-value.js';
import { serverPrefix } from './names.js';

export interface EpicChoice {
  readonly projectId: string;
  readonly epicId: string;
}

export interface EpicFilterStore {
  read(): EpicChoice | null;
  write(choice: EpicChoice | null): void;
}

const KEY = 'epic-filter';
const SEPARATOR = ':';

export const epicFilterStore = (serverId: string): EpicFilterStore => {
  const local = prefixedStore(serverPrefix(serverId));
  return {
    read: () => {
      const [projectId, epicId, ...rest] = (local.get(KEY) ?? '').split(SEPARATOR);
      return projectId === undefined ||
        projectId === '' ||
        epicId === undefined ||
        epicId === '' ||
        rest.length > 0
        ? null
        : { projectId, epicId };
    },
    write: (choice) => {
      if (choice === null) local.remove(KEY);
      else local.set(KEY, `${choice.projectId}${SEPARATOR}${choice.epicId}`);
    },
  };
};
