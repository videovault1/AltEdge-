// Stripe over plain fetch (no SDK): checkout, customer portal, webhook verification, subscription sync.
import type { PlanKey } from './config';
import { supabaseAdmin } from './supabase/server';
import { encode } from './stripe-core';

export { verifyStripeSignature } from './stripe-core';

const API = 'https://api.stripe.com/v1';

export async function stripe<T>(method: 'GET' | 'POST', path: string, params: Record<string, unknown> = {}): Promise<T> {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error('STRIPE_SECRET_KEY is not set');
  const body = encode(params).join('&');
  const url = method === 'GET' && body ? `${API}${path}?${body}` : `${API}${path}`;
  const res = await fetch(url, {
    method,
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/x-www-form-urlencoded' },
    body: method === 'POST' ? body : undefined,
    cache: 'no-store',
  });
  const data = (await res.json()) as T & { error?: { message?: string } };
  if (!res.ok) throw new Error(`Stripe ${res.status}: ${data.error?.message ?? 'request failed'}`);
  return data;
}

export function priceIdFor(plan: PlanKey): string {
  const id = plan === 'yearly' ? process.env.STRIPE_PRICE_YEARLY : process.env.STRIPE_PRICE_MONTHLY;
  if (!id) throw new Error(`Stripe price for ${plan} is not set`);
  return id;
}

function planForPrice(priceId?: string): PlanKey | null {
  if (!priceId) return null;
  if (priceId === process.env.STRIPE_PRICE_YEARLY) return 'yearly';
  if (priceId === process.env.STRIPE_PRICE_MONTHLY) return 'monthly';
  return null;
}

export interface StripeSubscription {
  id: string;
  customer: string;
  status: string;
  cancel_at_period_end: boolean;
  current_period_end?: number;
  metadata?: Record<string, string>;
  items: { data: { price: { id: string }; current_period_end?: number }[] };
}

/** Mirrors a subscription onto the member's profile. */
export async function syncSubscription(sub: StripeSubscription, userIdHint?: string): Promise<void> {
  const sb = supabaseAdmin();
  const item = sub.items?.data?.[0];
  // Newer API versions moved the period end onto the subscription item.
  const periodEnd = sub.current_period_end ?? item?.current_period_end;
  const fields = {
    stripe_customer_id: sub.customer,
    sub_status: sub.status,
    sub_plan: planForPrice(item?.price?.id),
    sub_period_end: periodEnd ? new Date(periodEnd * 1000).toISOString() : null,
    sub_cancel_at_period_end: !!sub.cancel_at_period_end,
  };
  const userId = userIdHint ?? sub.metadata?.user_id;
  if (userId) {
    await sb.from('profiles').update(fields).eq('id', userId);
  } else {
    await sb.from('profiles').update(fields).eq('stripe_customer_id', sub.customer);
  }
}
