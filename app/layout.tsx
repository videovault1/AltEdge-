import './globals.css';
import type { Metadata, Viewport } from 'next';
import { Suspense, type ReactNode } from 'react';
import { Inter } from 'next/font/google';
import Link from 'next/link';
import { getViewer, trialLabel } from '@/lib/auth';
import { APP_NAME, HELPLINE } from '@/lib/config';
import { Nav } from '@/components/Nav';
import { Avatar } from '@/components/Avatar';
import { AiDock } from '@/components/AiDock';
import { ViewportGuard } from '@/components/ViewportGuard';

const inter = Inter({ subsets: ['latin'], display: 'swap', variable: '--font-inter' });

export const metadata: Metadata = {
  title: APP_NAME,
  description: 'Streak and matchup driven alt-line picks for the NBA, NFL and NHL',
  appleWebApp: { capable: true, title: APP_NAME, statusBarStyle: 'black-translucent' },
};

export const viewport: Viewport = { themeColor: '#090c10', width: 'device-width', initialScale: 1, viewportFit: 'cover' };

export default async function RootLayout({ children }: { children: ReactNode }) {
  const viewer = await getViewer().catch(() => null);
  const member = viewer && viewer.hasAccess && viewer.termsOk;
  return (
    <html lang="en" className={inter.variable}>
      <body>
        {/* Only this area scrolls, never the page itself, so the top bar and tabs can't get dragged along on iPhone. */}
        <div className="scroller">
          <header className="topbar">
            <Link href={member ? '/picks' : '/results'} className="brand" aria-label={APP_NAME}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/brand/emblem.webp" alt="" className="brand-emblem" />
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/brand/wordmark.webp" alt={APP_NAME} className="brand-word" />
            </Link>
            <div className="row">
              {viewer?.isAdmin && (
                <Link href="/admin" className="admin-link">
                  Admin
                </Link>
              )}
              {viewer && (
                <Link href="/settings" aria-label="Settings">
                  <Avatar url={viewer.profile.avatar_url} name={viewer.profile.display_name ?? viewer.profile.handle} size={32} />
                </Link>
              )}
            </div>
          </header>
          {viewer?.access === 'trial' && (
            <Link href="/subscribe" className="trialbar">
              Free trial · {trialLabel(viewer.trialMsLeft)} · See plans
            </Link>
          )}
          <main className="wrap">{children}</main>
          <footer className="rg">
            21+ only. {APP_NAME} is not a sportsbook and takes no bets. Picks are opinions, not guarantees; you are responsible for your own bets.{' '}
            <Link href="/terms">Terms &amp; Disclaimer</Link>. Gambling problem? Call or text 1-800-MY-RESET (FL: {HELPLINE.florida}).
          </footer>
          {member && <div className="nav-space" aria-hidden />}
        </div>
        <ViewportGuard />
        {member && (
          <>
            <Suspense fallback={null}>
              <AiDock />
            </Suspense>
            <Nav />
          </>
        )}
      </body>
    </html>
  );
}
