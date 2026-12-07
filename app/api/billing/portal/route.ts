import { NextResponse } from 'next/server';
import { getViewer } from '@/lib/auth';
import { ensurePortal, stripe } from '@/lib/stripe';

export const dynamic = 'force-dynamic';

/** Stripe customer portal: change plan, update card, cancel. */
async function handler(req: Request) {
  const origin = new URL(req.url).origin;
  const v = await getViewer();
  if (!v) return NextResponse.redirect(`${origin}/login`, 303);
  if (!v.profile.stripe_customer_id) return NextResponse.redirect(`${origin}/subscribe`, 303);
  try {
    const session = await stripe<{ url: string }>('POST', '/billing_portal/sessions', {
      customer: v.profile.stripe_customer_id,
      configuration: await ensurePortal(origin),
      return_url: `${origin}/settings`,
    });
    return NextResponse.redirect(session.url, 303);
  } catch (e) {
    console.error(e);
    return NextResponse.redirect(`${origin}/settings?error=portal`, 303);
  }
}

export const POST = handler;
export const GET = handler;
