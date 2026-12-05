import type { ReactNode } from 'react';
import { NavLink } from 'react-router';

import { useBottomBar } from './bottom-bar.js';
import { useGuardedClick } from './leave-guard.js';
import './phone-nav.css';
import { NavCount } from './NavCount.js';
import { useNavCounts } from './nav-counts.js';
import { NAV_ITEMS, SETTINGS_ITEM, type NavItem } from './nav-items.js';

const ITEMS: readonly NavItem[] = [...NAV_ITEMS, SETTINGS_ITEM];

export function PhoneNav(): ReactNode {
  const shown = useBottomBar();
  const counts = useNavCounts();
  const guarded = useGuardedClick();
  if (!shown) return null;
  return (
    <nav className="rumo-phone-nav" aria-label="Main">
      {ITEMS.map((item) => {
        const Glyph = item.icon;
        const count = item.count === 'needs-me' ? counts.needsMe : counts.proposals;
        return (
          <NavLink
            key={item.to}
            className="rumo-phone-nav-link"
            to={item.to}
            end={item.to === '/'}
            onClick={guarded(item.to)}
          >
            {({ isActive }) => (
              <>
                <Glyph
                  size="var(--rumo-icon-lg)"
                  weight={isActive ? 'fill' : 'bold'}
                  aria-hidden="true"
                />
                {item.label}
                {item.count === undefined ? null : (
                  <span className="rumo-phone-nav-count">
                    <NavCount kind={item.count} count={count} />
                  </span>
                )}
              </>
            )}
          </NavLink>
        );
      })}
    </nav>
  );
}
