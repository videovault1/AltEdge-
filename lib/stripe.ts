// Stripe over plain fetch (no SDK): checkout, customer portal, webhook verification, subscription sync.
import type { PlanKey } from './config';
import { supabaseAdmin } from './supabase/server';
import { creditReferral } from './referrals';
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
// The yearly price moved from $59.99 to $79.99 (new lookup key); the old one still maps to 'yearly' for anyone on it.
const LOOKUP: Record<PlanKey, string> = { monthly: 'altedge_monthly', halfyear: 'altedge_6month', yearly: 'altedge_yearly_7999' };
const OLD_YEARLY = 'altedge_yearly';
const PRICE_SPEC: Record<PlanKey, { cents: number; interval: 'month' | 'year'; count: number; nickname: string }> = {
  monthly: { cents: 999, interval: 'month', count: 1, nickname: 'Monthly' },
  halfyear: { cents: 4999, interval: 'month', count: 6, nickname: '6 months' },
  yearly: { cents: 7999, interval: 'year', count: 1, nickname: 'Yearly' },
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
    const product = found.data[0]?.product ?? (await stripe<{ id: string }>('POST', '/products', { name: 'AltEdge Membership', description: 'Daily NBA, NFL and NHL picks, research tools and AI assistant.' })).id;
    for (const plan of missing) {
      const spec = PRICE_SPEC[plan];
      const p = await stripe<StripePrice>('POST', '/prices', {
        product,
        currency: 'usd',
        unit_amount: spec.cents,
        recurring: { interval: spec.interval, interval_count: spec.count },
        lookup_key: LOOKUP[plan],
        transfer_lookup_key: true,
        nickname: spec.nickname,
      });
      ids[plan] = p.id;
    }
  }
  priceCache = { mode: stripeMode(), ids: ids as Record<PlanKey, string> };
  return priceCache.ids;
}

export async function priceIdFor(plan: PlanKey): Promise<string> {
  const env = plan === 'yearly' ? process.env.STRIPE_PRICE_YEARLY : plan === 'halfyear' ? process.env.STRIPE_PRICE_HALFYEAR : process.env.STRIPE_PRICE_MONTHLY;
  if (env) return env;
  return (await ensurePrices())[plan];
}

function planForPrice(price?: { id: string; lookup_key?: string | null }): PlanKey | null {
  if (!price) return null;
  if (price.id === process.env.STRIPE_PRICE_YEARLY || price.lookup_key === LOOKUP.yearly || price.lookup_key === OLD_YEARLY) return 'yearly';
  if (price.id === process.env.STRIPE_PRICE_HALFYEAR || price.lookup_key === LOOKUP.halfyear) return 'halfyear';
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
  // Stripe only reveals a signing secret at creation, so make a new endpoint, then retire older ones
  // (same URL, or the app's previous address after a domain change).
  const created = await stripe<{ id: string; secret: string }>('POST', '/webhook_endpoints', {
    url,
    enabled_events: WEBHOOK_EVENTS,
    description: 'AltEdge memberships',
  });
  const state = { id: created.id, url, secret: created.secret };
  await setState(key, state);
  const list = await stripe<{ data: { id: string; url: string; status?: string }[] }>('GET', '/webhook_endpoints', { limit: 100 });
  const retire = list.data.filter((w) => w.id !== created.id && w.status !== 'disabled' && (w.url === url || w.id === saved?.id));
  for (const w of retire) await stripe('POST', `/webhook_endpoints/${w.id}`, { disabled: true }).catch(() => null);
  return state;
}

/** Customer portal settings: members can update their card, see invoices, switch plan or cancel. */
export async function ensurePortal(origin: string, refresh = false): Promise<string> {
  const key = `stripe_portal_${stripeMode()}`;
  const saved = await getState<{ id: string; origin?: string }>(key);
  if (saved?.id && !(refresh && saved.origin !== origin)) return saved.id;
  if (saved?.id) {
    // Admin re-ran setup: point the portal's links at this address and offer the current plans for switching.
    const cur = await ensurePrices();
    const prod = (await stripe<{ data: StripePrice[] }>('GET', '/prices', { lookup_keys: Object.values(LOOKUP), active: true })).data[0]?.product;
    await stripe('POST', `/billing_portal/configurations/${saved.id}`, {
      business_profile: { terms_of_service_url: `${origin}/terms`, privacy_policy_url: `${origin}/terms` },
      default_return_url: `${origin}/settings`,
      ...(prod
        ? { features: { subscription_update: { enabled: true, default_allowed_updates: ['price'], proration_behavior: 'create_prorations', products: [{ product: prod, prices: [cur.monthly, cur.halfyear, cur.yearly] }] } } }
        : {}),
    });
    await setState(key, { id: saved.id, origin });
    return saved.id;
  }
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
        ? { enabled: true, default_allowed_updates: ['price'], proration_behavior: 'create_prorations', products: [{ product, prices: [ids.monthly, ids.halfyear, ids.yearly] }] }
        : { enabled: false },
    },
  });
  await setState(key, { id: cfg.id, origin });
  return cfg.id;
}

/** One-tap setup from the admin page: prices, webhook and portal for whichever key is set. */
export async function setupStripe(origin: string) {
  const ids = await ensurePrices();
  const hook = await ensureWebhook(origin);
  const portal = await ensurePortal(origin, true);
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
  // A referred member's first paid subscription: their referrer is owed the payout.
  if (sub.status === 'active') {
    const id = userId ?? (await sb.from('profiles').select('id').eq('stripe_customer_id', sub.customer).maybeSingle()).data?.id;
    if (id) await creditReferral(id).catch((e) => console.error('referral credit', e));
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
