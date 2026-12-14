// Who gets in, and why. Pure logic, unit-tested.

export interface Profile {
  id: string;
  email: string;
  handle: string;
  display_name: string | null;
  avatar_url: string | null;
  bio: string | null;
  access: 'standard' | 'comped' | 'banned';
  trial_ends_at: string;
  terms_version: string | null;
  terms_accepted_at: string | null;
  age_confirmed_at: string | null;
  stripe_customer_id: string | null;
  sub_status: string | null;
  sub_plan: string | null;
  sub_period_end: string | null;
  sub_cancel_at_period_end: boolean;
  created_at: string;
  /** The sportsbook app they bet on (lib/books key); null = best price anywhere. */
  sportsbook?: string | null;
  /** Newest "What's new" update they dismissed. */
  seen_update?: string | null;
}

/** How someone gets in: admin, comped (you approved them), paying, on trial, expired, or banned. */
export type AccessKind = 'admin' | 'comped' | 'subscribed' | 'trial' | 'expired' | 'banned';

const PAID = ['active', 'trialing', 'past_due'];

export function accessOf(p: Profile, isAdmin: boolean): { kind: AccessKind; trialMsLeft: number } {
  const trialMsLeft = Math.max(0, new Date(p.trial_ends_at).getTime() - Date.now());
  if (p.access === 'banned') return { kind: 'banned', trialMsLeft: 0 };
  if (isAdmin) return { kind: 'admin', trialMsLeft };
  if (p.access === 'comped') return { kind: 'comped', trialMsLeft };
  if (p.sub_status && PAID.includes(p.sub_status)) return { kind: 'subscribed', trialMsLeft };
  if (trialMsLeft > 0) return { kind: 'trial', trialMsLeft };
  return { kind: 'expired', trialMsLeft: 0 };
}

export function trialLabel(ms: number): string {
  const h = Math.floor(ms / 3600e3);
  if (h >= 1) return `${h}h left`;
  return `${Math.max(1, Math.floor(ms / 60e3))}m left`;
}
