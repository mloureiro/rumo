import { useState } from 'react';

import { useServers } from '../servers/index.js';
import { useSession } from '../session/SessionProvider.js';
import { failureSentence } from './request-failure.js';
import { useFailure } from './use-failure.js';

export function useSignOut(onDone?: () => void) {
  const { active } = useServers();
  const session = useSession();
  const { failure, report, clear } = useFailure();
  const [busy, setBusy] = useState(false);
  const signOut = (): void => {
    if (busy || active === null) return;
    setBusy(true);
    clear();
    session
      .signOut(active.id)
      .then(onDone, (error: unknown) => report(failureSentence('Signing out failed.', error)))
      .finally(() => setBusy(false));
  };
  return { busy, failure, signOut };
}
