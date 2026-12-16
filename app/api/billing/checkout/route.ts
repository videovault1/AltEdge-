import { NextResponse } from 'next/server';
import { getViewer } from '@/lib/auth';
import { customerFor, priceIdFor, stripe } from '@/lib/stripe';
import type { PlanKey } from '@/lib/config';

export const dynamic = 'force-dynamic';

/** Form POST from /subscribe: creates a Stripe Checkout session and redirects to it. */
export async function POST(req: Request) {
  const origin = new URL(req.url).origin;
  const v = await getViewer();
  if (!v) return NextResponse.redirect(`${origin}/login`, 303);
  if (!v.termsOk) return NextResponse.redirect(`${origin}/accept`, 303);
  if (v.access === 'banned') return NextResponse.redirect(`${origin}/subscribe`, 303);

  const form = await req.formData();
  const raw = form.get('plan');
  const plan: PlanKey = raw === 'yearly' ? 'yearly' : raw === 'halfyear' ? 'halfyear' : 'monthly';
  try {
    // Already paying: manage the existing subscription instead of starting a second one.
    const paying = ['active', 'trialing', 'past_due'].includes(v.profile.sub_status ?? '');
    if ((v.access === 'subscribed' || paying) && v.profile.stripe_customer_id) {
      return NextResponse.redirect(`${origin}/api/billing/portal`, 307);
    }
    const customer = await customerFor(v.userId, v.email, v.profile.stripe_customer_id);
    const session = await stripe<{ url: string }>('POST', '/checkout/sessions', {
      mode: 'subscription',
      customer,
      client_reference_id: v.userId,
      line_items: [{ price: await priceIdFor(plan), quantity: 1 }],
      subscription_data: { metadata: { user_id: v.userId, plan } },
      allow_promotion_codes: true,
      success_url: `${origin}/settings?billing=success`,
      cancel_url: `${origin}/subscribe?canceled=1`,
    });
    return NextResponse.redirect(session.url, 303);
  } catch (e) {
    console.error(e);
    return NextResponse.redirect(`${origin}/subscribe?error=checkout`, 303);
  }
}
