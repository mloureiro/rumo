import { useState } from 'react';

import { useFailure } from '../components/use-failure.js';
import { useKeys } from './KeysProvider.js';

export function useLock(onDone?: () => void) {
  const { lock } = useKeys();
  const { failure, note, clear } = useFailure();
  const [busy, setBusy] = useState(false);
  const run = (): void => {
    if (busy) return;
    setBusy(true);
    clear();
    lock()
      .then(onDone, () => note('Locking failed.'))
      .finally(() => setBusy(false));
  };
  return { busy, failure, lock: run };
}
