import { useEffect, useState } from 'react';

import { useClock } from './clock.js';

export function useShownSince(): number {
  const clock = useClock();
  const [shownAt, setShownAt] = useState(0);
  useEffect(() => {
    const note = (): void => {
      if (document.visibilityState === 'visible') setShownAt(clock());
    };
    document.addEventListener('visibilitychange', note);
    return () => document.removeEventListener('visibilitychange', note);
  }, [clock]);
  return shownAt;
}
