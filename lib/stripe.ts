// Stripe over plain fetch (no SDK): checkout, customer portal, webhook verification, subscription sync.
import type { PlanKey } from './config';
import { supabaseAdmin } from './supabase/server';
import { encode } from './stripe-core';
import { getState, setState } from './db';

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

/** 'test' for sandbox keys, 'live' for real ones. Setup is kept separately for each. */
export function stripeMode(): 'live' | 'test' {
  return (process.env.STRIPE_SECRET_KEY ?? '').includes('_live_') ? 'live' : 'test';
}

// Prices are found by lookup key, so the app creates them itself; no price IDs to copy around.
const LOOKUP: Record<PlanKey, string> = { monthly: 'altedge_monthly', yearly: 'altedge_yearly' };
const PRICE_SPEC: Record<PlanKey, { cents: number; interval: 'month' | 'year' }> = {
  monthly: { cents: 999, interval: 'month' },
  yearly: { cents: 5999, interval: 'year' },
};
interface StripePrice {
  id: string;
  lookup_key?: string | null;
  product: string;
}
let priceCache: { mode: string; ids: Record<PlanKey, string> } | null = null;

/** Finds the membership prices, creating the product and prices the first time. */
export async function ensurePrices(): Promise<Record<PlanKey, string>> {
  if (priceCache?.mode === stripeMode()) return priceCache.ids;
  const found = await stripe<{ data: StripePrice[] }>('GET', '/prices', {
    lookup_keys: Object.values(LOOKUP),
    active: true,
    limit: 10,
  });
  const ids: Partial<Record<PlanKey, string>> = {};
  for (const p of found.data) {
    const plan = (Object.keys(LOOKUP) as PlanKey[]).find((k) => LOOKUP[k] === p.lookup_key);
    if (plan) ids[plan] = p.id;
  }
  const missing = (Object.keys(LOOKUP) as PlanKey[]).filter((k) => !ids[k]);
  if (missing.length) {
    const product = found.data[0]?.product ?? (await stripe<{ id: string }>('POST', '/products', { name: 'AltEdge Membership', description: 'Daily NBA and NFL picks, research tools and AI assistant.' })).id;
    for (const plan of missing) {
      const spec = PRICE_SPEC[plan];
      const p = await stripe<StripePrice>('POST', '/prices', {
        product,
        currency: 'usd',
        unit_amount: spec.cents,
        recurring: { interval: spec.interval },
        lookup_key: LOOKUP[plan],
        transfer_lookup_key: true,
        nickname: plan === 'monthly' ? 'Monthly' : 'Yearly',
      });
      ids[plan] = p.id;
    }
  }
  priceCache = { mode: stripeMode(), ids: ids as Record<PlanKey, string> };
  return priceCache.ids;
}

export async function priceIdFor(plan: PlanKey): Promise<string> {
  const env = plan === 'yearly' ? process.env.STRIPE_PRICE_YEARLY : process.env.STRIPE_PRICE_MONTHLY;
  if (env) return env;
  return (await ensurePrices())[plan];
}

function planForPrice(price?: { id: string; lookup_key?: string | null }): PlanKey | null {
  if (!price) return null;
  if (price.id === process.env.STRIPE_PRICE_YEARLY || price.lookup_key === LOOKUP.yearly) return 'yearly';
  if (price.id === process.env.STRIPE_PRICE_MONTHLY || price.lookup_key === LOOKUP.monthly) return 'monthly';
  return null;
}

const WEBHOOK_EVENTS = [
  'checkout.session.completed',
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
];
interface WebhookState {
  id: string;
  url: string;
  secret: string;
}

/** The webhook signing secret: from env if set, otherwise the one saved when the app created its endpoint. */
export async function webhookSecret(): Promise<string | null> {
  if (process.env.STRIPE_WEBHOOK_SECRET) return process.env.STRIPE_WEBHOOK_SECRET;
  return (await getState<WebhookState>(`stripe_webhook_${stripeMode()}`))?.secret ?? null;
}

/** Creates the app's webhook endpoint (once per mode) and keeps its signing secret server-side. */
export async function ensureWebhook(origin: string): Promise<WebhookState> {
  const url = `${origin}/api/billing/webhook`;
  const key = `stripe_webhook_${stripeMode()}`;
  const saved = await getState<WebhookState>(key);
  if (saved?.url === url) {
    const live = await stripe<{ id: string; status: string }>('GET', `/webhook_endpoints/${saved.id}`).catch(() => null);
    if (live) return saved;
  }
  // Stripe only reveals a signing secret at creation, so replace any older endpoint for this URL.
  const list = await stripe<{ data: { id: string; url: string }[] }>('GET', '/webhook_endpoints', { limit: 100 });
  for (const w of list.data.filter((w) => w.url === url)) await stripe('POST', `/webhook_endpoints/${w.id}`, { disabled: true });
  const created = await stripe<{ id: string; secret: string }>('POST', '/webhook_endpoints', {
    url,
    enabled_events: WEBHOOK_EVENTS,
    description: 'AltEdge memberships',
  });
  const state = { id: created.id, url, secret: created.secret };
  await setState(key, state);
  return state;
}

/** Customer portal settings: members can update their card, see invoices, switch plan or cancel. */
export async function ensurePortal(origin: string): Promise<string> {
  const key = `stripe_portal_${stripeMode()}`;
  const saved = await getState<{ id: string }>(key);
  if (saved?.id) return saved.id;
  const ids = await ensurePrices();
  const prices = await stripe<{ data: StripePrice[] }>('GET', '/prices', { lookup_keys: Object.values(LOOKUP), active: true });
  const product = prices.data[0]?.product;
  const cfg = await stripe<{ id: string }>('POST', '/billing_portal/configurations', {
    business_profile: { headline: 'Manage your AltEdge membership', terms_of_service_url: `${origin}/terms`, privacy_policy_url: `${origin}/terms` },
    default_return_url: `${origin}/settings`,
    features: {
      customer_update: { enabled: true, allowed_updates: ['email'] },
      invoice_history: { enabled: true },
      payment_method_update: { enabled: true },
      subscription_cancel: { enabled: true, mode: 'at_period_end', cancellation_reason: { enabled: true, options: ['too_expensive', 'unused', 'other'] } },
      subscription_update: product
        ? { enabled: true, default_allowed_updates: ['price'], proration_behavior: 'create_prorations', products: [{ product, prices: [ids.monthly, ids.yearly] }] }
        : { enabled: false },
    },
  });
  await setState(key, { id: cfg.id });
  return cfg.id;
}

/** One-tap setup from the admin page: prices, webhook and portal for whichever key is set. */
export async function setupStripe(origin: string) {
  const ids = await ensurePrices();
  const hook = await ensureWebhook(origin);
  const portal = await ensurePortal(origin);
  const result = { at: new Date().toISOString(), mode: stripeMode(), prices: ids, webhook: hook.url, webhookId: hook.id, portal };
  await setState(`stripe_setup_${stripeMode()}`, result);
  return result;
}

export interface StripeSubscription {
  id: string;
  customer: string;
  status: string;
  cancel_at_period_end: boolean;
  current_period_end?: number;
  metadata?: Record<string, string>;
  items: { data: { price: { id: string; lookup_key?: string | null }; current_period_end?: number }[] };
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
    sub_plan: planForPrice(item?.price) ?? ((sub.metadata?.plan as PlanKey | undefined) ?? null),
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

/**
 * Pulls the member's latest subscription straight from Stripe and saves it.
 * Backs up the webhook: after checkout, and whenever a paying member lands on Settings or the paywall.
 */
export async function refreshSubscription(userId: string, customerId: string): Promise<boolean> {
  const list = await stripe<{ data: (StripeSubscription & { created: number })[] }>('GET', '/subscriptions', {
    customer: customerId,
    status: 'all',
    limit: 5,
  });
  const latest = [...list.data].sort((a, b) => b.created - a.created)[0];
  if (!latest) return false;
  await syncSubscription(latest, userId);
  return true;
}

/** The member's Stripe customer for the current key, creating one if missing (e.g. after switching from sandbox to live). */
export async function customerFor(userId: string, email: string, existing: string | null): Promise<string> {
  if (existing) {
    const found = await stripe<{ id: string; deleted?: boolean }>('GET', `/customers/${existing}`).catch(() => null);
    if (found && !found.deleted) return existing;
  }
  const c = await stripe<{ id: string }>('POST', '/customers', { email, metadata: { user_id: userId } });
  await supabaseAdmin().from('profiles').update({ stripe_customer_id: c.id }).eq('id', userId);
  return c.id;
}
