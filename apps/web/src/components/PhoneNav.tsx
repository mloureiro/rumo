import type { ReactNode } from 'react';
import { Link, NavLink, useMatch } from 'react-router';

import { useBottomBar } from './bottom-bar.js';
import './phone-nav.css';
import { UserCircle } from './icons.js';
import { MORE_PATH, NAV_ITEMS, SETTINGS_PATH, type NavItem } from './nav-items.js';

const ACCOUNT_ITEM: NavItem = { to: MORE_PATH, label: 'Account', icon: UserCircle };

const ITEMS: readonly NavItem[] = [...NAV_ITEMS, ACCOUNT_ITEM];

export function PhoneNav(): ReactNode {
  const shown = useBottomBar();
  const onSettings = useMatch(`${SETTINGS_PATH}/*`) !== null;
  if (!shown) return null;
  return (
    <nav className="rumo-phone-nav" aria-label="Main">
      {ITEMS.map((item) => {
        const Glyph = item.icon;
        const content = (current: boolean): ReactNode => (
          <>
            <Glyph
              size="var(--rumo-icon-lg)"
              weight={current ? 'fill' : 'bold'}
              aria-hidden="true"
            />
            {item.label}
          </>
        );
        return item.to === MORE_PATH && onSettings ? (
          <Link key={item.to} className="rumo-phone-nav-link" to={item.to} aria-current="page">
            {content(true)}
          </Link>
        ) : (
          <NavLink key={item.to} className="rumo-phone-nav-link" to={item.to} end={item.to === '/'}>
            {({ isActive }) => content(isActive)}
          </NavLink>
        );
      })}
    </nav>
  );
}
