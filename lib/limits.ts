// Custom builds (Build tab, slip, AI) are capped at 20 in any 24 hours, except on the 6-month and yearly plans
// (and for admins). Server only.
import type { Viewer } from './auth';
import { PLANS, type PlanKey } from './config';
import { supabaseAdmin } from './supabase/server';

export const BUILD_LIMIT = 20;
export const BUILD_WINDOW_MS = 24 * 3600e3;

export interface BuildQuota {
  unlimited: boolean;
  used: number;
  left: number;
  /** When the next build unlocks, once the limit is reached. */
  resetAt: string | null;
}

export function hasUnlimitedBuilds(v: Viewer): boolean {
  if (v.isAdmin) return true;
  // A paid 6-month or yearly subscription, whatever else the account has (free access included).
  const plan = v.profile.sub_plan as PlanKey | null;
  const paying = ['active', 'trialing', 'past_due'].includes(v.profile.sub_status ?? '');
  return paying && !!plan && plan in PLANS && PLANS[plan].unlimitedBuilds;
}

export async function buildQuota(v: Viewer): Promise<BuildQuota> {
  if (hasUnlimitedBuilds(v)) return { unlimited: true, used: 0, left: Infinity, resetAt: null };
  const since = new Date(Date.now() - BUILD_WINDOW_MS).toISOString();
  const { data } = await supabaseAdmin()
    .from('build_events')
    .select('created_at')
    .eq('user_id', v.userId)
    .gte('created_at', since)
    .order('created_at', { ascending: true })
    .limit(200);
  const times = ((data ?? []) as { created_at: string }[]).map((r) => r.created_at);
  const used = times.length;
  const left = Math.max(0, BUILD_LIMIT - used);
  // Unlocks when enough of the window's builds age out to get back under the limit.
  const resetAt = left === 0 ? new Date(new Date(times[used - BUILD_LIMIT]).getTime() + BUILD_WINDOW_MS).toISOString() : null;
  return { unlimited: false, used, left, resetAt };
}

export async function recordBuild(userId: string, origin: string): Promise<void> {
  await supabaseAdmin().from('build_events').insert({ user_id: userId, origin });
}

/** What to tell a member who hit the limit. */
export function limitMessage(q: BuildQuota): string {
  const at = q.resetAt
    ? new Date(q.resetAt).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' })
    : 'tomorrow';
  return `You've used all ${BUILD_LIMIT} custom builds for the last 24 hours. The next one unlocks ${at} ET. Want unlimited builds? The 6-month plan (${PLANS.halfyear.price}) and the yearly plan (${PLANS.yearly.price}) have no limit.`;
}
