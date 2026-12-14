'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

const TABS = [
  { href: '/picks', label: 'Picks', d: 'M4 6h16M4 12h16M4 18h10' },
  { href: '/build', label: 'Build', d: 'M12 5v14M5 12h14' },
  { href: '/streaks', label: 'Streaks', d: 'M12 3c.5 3 4 5 4 9a4 4 0 0 1-8 0c0-2 1-3.5 2-4.5.3 1.6 1.2 2.5 2 3 0-3-1-5 0-7.5z' },
  { href: '/feed', label: 'Feed', d: 'M4 6h7v7H4zM13 6h7v4h-7zM13 12h7v6h-7zM4 15h7v3H4z' },
  { href: '/record', label: 'Record', d: 'M5 19V9m7 10V5m7 14v-7' },
];

export function Nav() {
  const path = usePathname();
  return (
    <nav className="tabbar">
      {TABS.map((t) => {
        const active = path.startsWith(t.href);
        return (
          <Link key={t.href} href={t.href} className={active ? 'active' : ''}>
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d={t.d} />
            </svg>
            <span>{t.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
