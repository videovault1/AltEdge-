// Referral links: only accounts in `referrers` have them, one issued link per way they send it (text, Messenger,
// email, copied link). Only a sign-up that came through one of those links is credited (a database trigger checks
// the link's token from the sign-up), so every credit is proven to be from a link the referrer sent. The first
// time a referred member's subscription goes active, the referrer is owed their payout ($5). Server only.
import { supabaseAdmin } from './supabase/server';

export const REF_COOKIE = 'altedge_ref';

export type InviteChannel = 'text' | 'messenger' | 'email' | 'link';
const CHANNELS: InviteChannel[] = ['text', 'messenger', 'email', 'link'];

export interface ReferralRow {
  channel: InviteChannel | null;
  handle: string;
  joined: string;
  status: 'started' | 'paid' | 'void';
  amountCents: number;
  paidAt: string | null;
  paidOutAt: string | null;
}

export interface ReferralSummary {
  code: string;
  /** The referrer's issued link tokens, one per way of sending. */
  links: Record<InviteChannel, string>;
  /** Opens per way of sending. */
  opens: Record<InviteChannel, number>;
  clicks: number;
  payoutCents: number;
  started: number;
  paid: number;
  owedCents: number;
  paidOutCents: number;
  rows: ReferralRow[];
}

/** Counts a click and says whether the token is a live link issued by a referrer. */
export async function checkReferralCode(code: string): Promise<boolean> {
  if (!/^[a-z0-9]{6,20}$/.test(code)) return false;
  const { data } = await supabaseAdmin().rpc('count_referral_click', { ref_code: code });
  return data === true;
}

/** The member's referral link and who came through it; null for everyone without a link. */
export async function getReferralSummary(userId: string): Promise<ReferralSummary | null> {
  const sb = supabaseAdmin();
  const { data: r } = await sb.from('referrers').select('code, clicks, payout_cents, active').eq('user_id', userId).maybeSingle();
  if (!r || !r.active) return null;
  let { data: invites } = await sb.from('referral_invites').select('token, channel, clicks').eq('referrer_id', userId);
  if ((invites ?? []).length < CHANNELS.length) {
    await sb.from('referral_invites').upsert(
      CHANNELS.map((channel) => ({ referrer_id: userId, channel })),
      { onConflict: 'referrer_id,channel', ignoreDuplicates: true },
    );
    ({ data: invites } = await sb.from('referral_invites').select('token, channel, clicks').eq('referrer_id', userId));
  }
  const inv = (invites ?? []) as { token: string; channel: InviteChannel; clicks: number }[];
  const links = Object.fromEntries(inv.map((i) => [i.channel, i.token])) as Record<InviteChannel, string>;
  const opens = Object.fromEntries(CHANNELS.map((c) => [c, inv.find((i) => i.channel === c)?.clicks ?? 0])) as Record<InviteChannel, number>;
  const { data } = await sb
    .from('referrals')
    .select('channel, status, amount_cents, created_at, paid_at, paid_out_at, referred:profiles!referrals_referred_id_fkey(handle)')
    .eq('referrer_id', userId)
    .order('created_at', { ascending: false })
    .limit(500);
  const rows: ReferralRow[] = ((data ?? []) as unknown as {
    channel: InviteChannel | null;
    status: ReferralRow['status'];
    amount_cents: number;
    created_at: string;
    paid_at: string | null;
    paid_out_at: string | null;
    referred: { handle: string } | null;
  }[]).map((x) => ({
    channel: x.channel,
    handle: x.referred?.handle ?? 'member',
    joined: x.created_at,
    status: x.status,
    amountCents: x.amount_cents,
    paidAt: x.paid_at,
    paidOutAt: x.paid_out_at,
  }));
  const paidRows = rows.filter((x) => x.status === 'paid');
  return {
    code: r.code,
    links,
    opens,
    clicks: r.clicks,
    payoutCents: r.payout_cents,
    started: rows.filter((x) => x.status === 'started').length,
    paid: paidRows.length,
    owedCents: paidRows.filter((x) => !x.paidOutAt).reduce((s, x) => s + x.amountCents, 0),
    paidOutCents: paidRows.filter((x) => x.paidOutAt).reduce((s, x) => s + x.amountCents, 0),
    rows,
  };
}

/** First active subscription for a referred member: their referrer is owed the payout (once). */
export async function creditReferral(userId: string): Promise<void> {
  const sb = supabaseAdmin();
  const { data: ref } = await sb.from('referrals').select('id, referrer_id').eq('referred_id', userId).eq('status', 'started').maybeSingle();
  if (!ref) return;
  const { data: owner } = await sb.from('referrers').select('payout_cents').eq('user_id', ref.referrer_id).maybeSingle();
  await sb
    .from('referrals')
    .update({ status: 'paid', amount_cents: owner?.payout_cents ?? 500, paid_at: new Date().toISOString() })
    .eq('id', ref.id)
    .eq('status', 'started');
}

/** Admin: everyone with a referral link and what they're owed. */
export async function getReferrersForAdmin(): Promise<{ userId: string; handle: string; summary: ReferralSummary }[]> {
  const sb = supabaseAdmin();
  const { data } = await sb.from('referrers').select('user_id, profiles!referrers_user_id_fkey(handle)').eq('active', true);
  const out: { userId: string; handle: string; summary: ReferralSummary }[] = [];
  for (const r of (data ?? []) as unknown as { user_id: string; profiles: { handle: string } | null }[]) {
    const summary = await getReferralSummary(r.user_id);
    if (summary) out.push({ userId: r.user_id, handle: r.profiles?.handle ?? 'member', summary });
  }
  return out;
}

/** Admin: the referrer has been paid everything they're owed. */
export async function markReferralsPaidOut(referrerId: string): Promise<void> {
  await supabaseAdmin()
    .from('referrals')
    .update({ paid_out_at: new Date().toISOString() })
    .eq('referrer_id', referrerId)
    .eq('status', 'paid')
    .is('paid_out_at', null);
}
