import { NextResponse } from 'next/server';
import { getViewer } from '@/lib/auth';
import { priceIdFor, stripe } from '@/lib/stripe';
import { supabaseAdmin } from '@/lib/supabase/server';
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
  const plan: PlanKey = form.get('plan') === 'yearly' ? 'yearly' : 'monthly';
  try {
    // Already paying: manage the existing subscription instead of starting a second one.
    if (v.access === 'subscribed' && v.profile.stripe_customer_id) {
      return NextResponse.redirect(`${origin}/api/billing/portal`, 307);
    }
    let customer = v.profile.stripe_customer_id;
    if (!customer) {
      const c = await stripe<{ id: string }>('POST', '/customers', { email: v.email, metadata: { user_id: v.userId } });
      customer = c.id;
      await supabaseAdmin().from('profiles').update({ stripe_customer_id: customer }).eq('id', v.userId);
    }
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
