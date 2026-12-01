import { useMediaQuery } from '@mantine/hooks';

import { tokens } from '../theme/tokens.js';

export type LayoutTier = 'phone' | 'tablet' | 'desktop';

const { tablet, desktop } = tokens.breakpoint;

export const PHONE_QUERY = `(max-width: ${tablet - 0.01}em)`;
export const TABLET_QUERY = `(min-width: ${tablet}em) and (max-width: ${desktop - 0.01}em)`;
export const DESKTOP_QUERY = `(min-width: ${desktop}em)`;

const SYNC = { getInitialValueInEffect: false } as const;

export function useLayoutTier(): LayoutTier {
  const phone = useMediaQuery(PHONE_QUERY, false, SYNC) ?? false;
  const tabletTier = useMediaQuery(TABLET_QUERY, false, SYNC) ?? false;
  if (phone) return 'phone';
  return tabletTier ? 'tablet' : 'desktop';
}

export const useCompactShell = (): boolean => useLayoutTier() !== 'desktop';

export const usePhone = (): boolean => useLayoutTier() === 'phone';
