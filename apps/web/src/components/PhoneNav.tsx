import type { ReactNode } from 'react';
import { NavLink } from 'react-router';

import { useBottomBar } from './bottom-bar.js';
import './phone-nav.css';
import { NAV_ITEMS, SETTINGS_ITEM, type NavItem } from './nav-items.js';

const ITEMS: readonly NavItem[] = [...NAV_ITEMS, SETTINGS_ITEM];

export function PhoneNav(): ReactNode {
  const shown = useBottomBar();
  if (!shown) return null;
  return (
    <nav className="rumo-phone-nav" aria-label="Main">
      {ITEMS.map((item) => {
        const Glyph = item.icon;
        return (
          <NavLink key={item.to} className="rumo-phone-nav-link" to={item.to} end={item.to === '/'}>
            {({ isActive }) => (
              <>
                <Glyph
                  size="var(--rumo-icon-lg)"
                  weight={isActive ? 'fill' : 'bold'}
                  aria-hidden="true"
                />
                {item.label}
              </>
            )}
          </NavLink>
        );
      })}
    </nav>
  );
}
