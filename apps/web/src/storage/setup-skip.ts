import { serverPrefix } from './names.js';

export interface SetupSkipStore {
  read(): boolean;
  write(skipped: boolean): void;
}

const KEY = 'setup-skipped';

export const setupSkipStore = (serverId: string): SetupSkipStore => {
  const key = serverPrefix(serverId) + KEY;
  return {
    read: () => sessionStorage.getItem(key) === 'true',
    write: (skipped) => {
      if (skipped) sessionStorage.setItem(key, 'true');
      else sessionStorage.removeItem(key);
    },
  };
};
