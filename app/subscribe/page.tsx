import Link from 'next/link';
import { getViewer, requireUser, trialLabel } from '@/lib/auth';
import { refreshSubscription } from '@/lib/stripe';
import { PLANS, SUPPORT_EMAIL, TRIAL_HOURS, type PlanKey } from '@/lib/config';
import { signOut } from '../actions';

export const dynamic = 'force-dynamic';

export default async function SubscribePage({ searchParams }: { searchParams: Promise<{ canceled?: string; error?: string }> }) {
  let v = await requireUser();
  const sp = await searchParams;
  if (v.profile.stripe_customer_id && process.env.STRIPE_SECRET_KEY && v.access !== 'subscribed') {
    const updated = await refreshSubscription(v.userId, v.profile.stripe_customer_id).catch(() => false);
    if (updated) v = (await getViewer()) ?? v;
  }

  if (v.access === 'banned') {
    return (
      <div className="auth">
        <h1>Account suspended</h1>
        <p className="muted">This account no longer has access. Contact {SUPPORT_EMAIL} with questions.</p>
        <form action={signOut}>
          <button className="btn">Sign out</button>
        </form>
      </div>
    );
  }

  const heading =
    v.access === 'trial'
      ? `Free trial: ${trialLabel(v.trialMsLeft)}`
      : v.access === 'subscribed'
        ? 'You are subscribed'
        : v.access === 'admin' || v.access === 'comped'
          ? 'You have free access'
          : 'Your free trial has ended';

  return (
    <div className="stack">
      <div className="section-head">
        <h1>{heading}</h1>
        <p className="muted">
          {v.access === 'expired'
            ? `Your ${TRIAL_HOURS}-hour trial is over. Subscribe to keep getting daily picks, the builder, streak board, AI assistant and the community.`
            : 'Daily picks in 4 tiers, the builder, streak board, line ladder, AI assistant and the community.'}
        </p>
      </div>

      {sp.canceled && <p className="notice">Checkout canceled. You have not been charged.</p>}
      {sp.error && <p className="notice">Checkout couldn&apos;t start. Try again, or contact {SUPPORT_EMAIL}.</p>}

      {v.access === 'subscribed' ? (
        <form action="/api/billing/portal" method="post">
          <button className="btn primary big">Manage billing</button>
        </form>
      ) : v.access === 'admin' || v.access === 'comped' ? (
        <Link href="/picks" className="btn primary big center">
          Go to picks
        </Link>
      ) : (
        <div className="plans">
          {(Object.keys(PLANS) as PlanKey[]).map((k) => (
            <form key={k} action="/api/billing/checkout" method="post" className={`plan card ${k === 'yearly' ? 'best' : ''}`}>
              <input type="hidden" name="plan" value={k} />
              {k === 'yearly' && <span className="tag hot">Best value</span>}
              <div className="plan-name">{PLANS[k].label}</div>
              <div className="plan-price">
                {PLANS[k].price}
                <small>/{PLANS[k].per}</small>
              </div>
              <div className="muted small">{PLANS[k].note}</div>
              <button className="btn primary">Subscribe</button>
            </form>
          ))}
        </div>
      )}

      <p className="muted small">
        Monthly is charged today and then automatically on the same day every month; yearly renews on the same date each year, until you cancel. Cancel
        anytime in Settings &gt; Manage billing and keep access through the period you paid for. Apple Pay, Google Pay and cards accepted. Payments are
        processed securely by Stripe. Subscribing doesn&apos;t place any bets: you pay only for access to our analysis. See the{' '}
        <Link href="/terms">Terms &amp; Disclaimer</Link>.
      </p>
      <p className="muted small">
        Want proof first? Every official pick is tracked publicly on the <Link href="/results">results page</Link>.
      </p>
      <form action={signOut}>
        <button className="link">Sign out</button>
      </form>
    </div>
  );
}
