import type { ReactNode } from 'react';
import { hashOf, type Section } from '../features/sections/sectionRoute';
import './AppFrame.css';

const ICON = {
  live: (
    <>
      <circle cx="12" cy="10" r="3" />
      <path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z" />
    </>
  ),
  orders: (
    <>
      <path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" />
      <path d="M9 8h6M9 12h6" />
    </>
  ),
  couriers: (
    <>
      <circle cx="6" cy="17" r="3" />
      <circle cx="18" cy="17" r="3" />
      <path d="M9 17h6l-3-7h4l2 7M12 10l-2-3H7" />
    </>
  ),
  shops: (
    <>
      <path d="M4 9l1.5-5h13L20 9M4 9h16v11H4zM4 9a3 3 0 0 0 5.3 1.9A3 3 0 0 0 12 12a3 3 0 0 0 2.7-1.1A3 3 0 0 0 20 9" />
      <path d="M10 20v-5h4v5" />
    </>
  ),
  numbers: <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />,
  count: (
    <>
      <path d="M9 4h6v3H9z" />
      <path d="M15 5h3v16H6V5h3" />
      <path d="M9 13l2 2 4-4" />
    </>
  ),
} satisfies Record<Section, ReactNode>;

const ITEMS: readonly { section: Section; label: string }[] = [
  { section: 'live', label: 'المباشر' },
  { section: 'orders', label: 'الطلبات' },
  { section: 'couriers', label: 'المناديب' },
  { section: 'shops', label: 'المحلات' },
  { section: 'numbers', label: 'الأرقام' },
  { section: 'count', label: 'الجرد' },
];

interface NavRailProps {
  readonly current: Section;
  /** Red numbers: orders waiting for the office, shops waiting for confirmation. */
  readonly badges: Partial<Record<Section, number>>;
}

export function NavRail({ current, badges }: NavRailProps) {
  return (
    <nav className="nav" aria-label="الأقسام" data-testid="nav-rail">
      <div className="nav__brand">مشوار</div>
      {ITEMS.map(({ section, label }) => {
        const count = badges[section] ?? 0;
        return (
          <a
            key={section}
            href={hashOf(section)}
            className="nav__link"
            aria-current={section === current ? 'page' : undefined}
            data-testid={`nav-${section}`}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              {ICON[section]}
            </svg>
            {label}
            {count > 0 ? <span className="nav__dot tabular-nums" dir="ltr">{count > 99 ? '99+' : count}</span> : null}
          </a>
        );
      })}
    </nav>
  );
}
