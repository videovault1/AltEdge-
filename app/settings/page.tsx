import Link from 'next/link';
import { requireUser, trialLabel } from '@/lib/auth';
import { HELPLINE, PLANS, SUPPORT_EMAIL, type PlanKey } from '@/lib/config';
import { ProfileForm } from '@/components/ProfileForm';
import { signOut } from '../actions';

export const dynamic = 'force-dynamic';

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ billing?: string; error?: string }> }) {
  const v = await requireUser();
  const sp = await searchParams;
  const p = v.profile;
  const renew = p.sub_period_end ? new Date(p.sub_period_end).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : null;
  const plan = p.sub_plan && p.sub_plan in PLANS ? PLANS[p.sub_plan as PlanKey] : null;

  return (
    <div className="stack">
      <h2>Settings</h2>
      {sp.billing === 'success' && <p className="notice">You&apos;re subscribed. Thanks! It can take a few seconds to show here.</p>}
      {sp.error && <p className="notice">Couldn&apos;t open billing. Try again.</p>}

      <ProfileForm initial={{ handle: p.handle, displayName: p.display_name ?? '', bio: p.bio ?? '', avatarUrl: p.avatar_url }} />
      <Link href={`/u/${p.handle}`}>View my public profile</Link>

      <div className="card stack tight">
        <strong>Membership</strong>
        <div className="muted small">
          {v.access === 'subscribed' && plan
            ? `${plan.label} · ${plan.price}/${plan.per} · ${p.sub_cancel_at_period_end ? `ends ${renew}` : `renews ${renew}`}${p.sub_status === 'past_due' ? ' · payment failed, update your card' : ''}`
            : v.access === 'trial'
              ? `Free trial · ${trialLabel(v.trialMsLeft)}`
              : v.access === 'comped' || v.access === 'admin'
                ? 'Free access'
                : 'No active plan'}
        </div>
        {p.stripe_customer_id ? (
          <form action="/api/billing/portal" method="post">
            <button className="btn">Manage billing (change plan, card, cancel)</button>
          </form>
        ) : (
          v.access !== 'comped' && v.access !== 'admin' && (
            <Link href="/subscribe" className="btn primary center">
              See plans
            </Link>
          )
        )}
      </div>

      <div className="card stack tight">
        <strong>Play responsibly</strong>
        <p className="muted small">
          Set a budget and stick to it. Help is free and confidential 24/7: {HELPLINE.nationalText}. Florida: {HELPLINE.florida}. To close your account or
          take a break, email {SUPPORT_EMAIL}.
        </p>
      </div>

      <Link href="/terms">Terms of Use &amp; Disclaimer</Link>
      <form action={signOut}>
        <button className="btn">Sign out</button>
      </form>
    </div>
  );
}
