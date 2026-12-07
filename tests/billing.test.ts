// Access rules + Stripe helpers. Run: npm run test:engine
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { accessOf, type Profile } from '../lib/access';
import { encode, verifyStripeSignature } from '../lib/stripe-core';

const base: Profile = {
  id: 'u1', email: 'a@b.co', handle: 'ab', display_name: null, avatar_url: null, bio: null, access: 'standard',
  trial_ends_at: new Date(Date.now() + 47 * 3600e3).toISOString(), terms_version: 'x', terms_accepted_at: null, age_confirmed_at: null,
  stripe_customer_id: null, sub_status: null, sub_plan: null, sub_period_end: null, sub_cancel_at_period_end: false, created_at: '',
};
const expired = new Date(Date.now() - 1000).toISOString();

assert.equal(accessOf(base, false).kind, 'trial');
assert.ok(accessOf(base, false).trialMsLeft > 46 * 3600e3);
assert.equal(accessOf({ ...base, trial_ends_at: expired }, false).kind, 'expired', 'trial ends permanently after 48h');
assert.equal(accessOf({ ...base, trial_ends_at: expired, sub_status: 'active' }, false).kind, 'subscribed');
assert.equal(accessOf({ ...base, trial_ends_at: expired, sub_status: 'past_due' }, false).kind, 'subscribed', 'grace while Stripe retries');
assert.equal(accessOf({ ...base, trial_ends_at: expired, sub_status: 'canceled' }, false).kind, 'expired');
assert.equal(accessOf({ ...base, trial_ends_at: expired, sub_status: 'unpaid' }, false).kind, 'expired');
assert.equal(accessOf({ ...base, trial_ends_at: expired, access: 'comped' }, false).kind, 'comped', 'approved emails skip the paywall');
assert.equal(accessOf({ ...base, access: 'banned', sub_status: 'active' }, false).kind, 'banned', 'ban beats everything');
assert.equal(accessOf({ ...base, trial_ends_at: expired }, true).kind, 'admin');

// Stripe form encoding
const enc = encode({
  mode: 'subscription',
  line_items: [{ price: 'price_1', quantity: 1 }],
  subscription_data: { metadata: { user_id: 'u1' } },
  allow_promotion_codes: true,
  skip: undefined,
}).join('&');
assert.equal(
  enc,
  'mode=subscription&line_items%5B0%5D%5Bprice%5D=price_1&line_items%5B0%5D%5Bquantity%5D=1&subscription_data%5Bmetadata%5D%5Buser_id%5D=u1&allow_promotion_codes=true',
);

// Webhook signatures
const secret = 'whsec_test';
const payload = JSON.stringify({ type: 'customer.subscription.updated' });
const t = Math.floor(Date.now() / 1000);
const sig = createHmac('sha256', secret).update(`${t}.${payload}`).digest('hex');
assert.ok(verifyStripeSignature(payload, `t=${t},v1=${sig}`, secret));
assert.ok(verifyStripeSignature(payload, `t=${t},v1=deadbeef,v1=${sig}`, secret), 'any matching v1 passes');
assert.ok(!verifyStripeSignature(payload + ' ', `t=${t},v1=${sig}`, secret), 'tampered body fails');
assert.ok(!verifyStripeSignature(payload, `t=${t},v1=${sig}`, 'whsec_other'), 'wrong secret fails');
assert.ok(!verifyStripeSignature(payload, `t=${t - 600},v1=${createHmac('sha256', secret).update(`${t - 600}.${payload}`).digest('hex')}`, secret), 'replay outside 5 min fails');
assert.ok(!verifyStripeSignature(payload, null, secret));
console.log('Billing tests passed.');
