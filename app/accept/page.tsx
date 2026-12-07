import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getViewer } from '@/lib/auth';
import { acceptTerms } from './actions';
import { signOut } from '../actions';

export const dynamic = 'force-dynamic';

export default async function AcceptPage({ searchParams }: { searchParams: Promise<{ missing?: string }> }) {
  const v = await getViewer();
  if (!v) redirect('/login');
  if (v.termsOk) redirect('/picks');
  const { missing } = await searchParams;
  return (
    <div className="auth">
      <h1>Before you continue</h1>
      <p className="muted">Please confirm the following to use the app.</p>
      <form action={acceptTerms} className="stack">
        <label className="toggle">
          <input type="checkbox" name="age" /> I am 21 or older (or the legal betting age where I live, if higher).
        </label>
        <label className="toggle">
          <input type="checkbox" name="terms" /> I have read and agree to the{' '}
          <Link href="/terms" target="_blank">
            Terms of Use &amp; Disclaimer
          </Link>
          , including that picks are not guarantees and I am responsible for my own bets.
        </label>
        {missing && <p className="notice">Both boxes are required.</p>}
        <button className="btn primary">Continue</button>
      </form>
      <form action={signOut}>
        <button className="link">Sign out</button>
      </form>
    </div>
  );
}
