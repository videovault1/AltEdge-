import { NextResponse } from 'next/server';
import { stripe, syncSubscription, verifyStripeSignature, webhookSecret, type StripeSubscription } from '@/lib/stripe';
import { supabaseAdmin } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

interface StripeEvent {
  type: string;
  data: { object: Record<string, unknown> };
}

export async function POST(req: Request) {
  const secret = await webhookSecret();
  const payload = await req.text();
  if (!secret || !verifyStripeSignature(payload, req.headers.get('stripe-signature'), secret)) {
    return NextResponse.json({ error: 'bad signature' }, { status: 400 });
  }
  const event = JSON.parse(payload) as StripeEvent;
  try {
    if (event.type === 'checkout.session.completed') {
      const s = event.data.object as { customer?: string; subscription?: string; client_reference_id?: string };
      if (s.client_reference_id && s.customer) {
        await supabaseAdmin().from('profiles').update({ stripe_customer_id: s.customer }).eq('id', s.client_reference_id);
      }
      if (s.subscription) {
        const sub = await stripe<StripeSubscription>('GET', `/subscriptions/${s.subscription}`);
        await syncSubscription(sub, s.client_reference_id);
      }
    } else if (
      event.type === 'customer.subscription.created' ||
      event.type === 'customer.subscription.updated' ||
      event.type === 'customer.subscription.deleted'
    ) {
      await syncSubscription(event.data.object as unknown as StripeSubscription);
    }
  } catch (e) {
    console.error('stripe webhook', e);
    return NextResponse.json({ error: 'handler failed' }, { status: 500 });
  }
  return NextResponse.json({ received: true });
}
