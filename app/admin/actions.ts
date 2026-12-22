'use server';
import { revalidatePath } from 'next/cache';
import { requireAdmin } from '@/lib/auth';
import { markReferralsPaidOut } from '@/lib/referrals';
import { supabaseAdmin } from '@/lib/supabase/server';
import { generateSlate } from '@/lib/pipeline/generate';
import { generateMix } from '@/lib/pipeline/mix';
import { generateMma } from '@/lib/pipeline/mma';
import { generateLongshot } from '@/lib/pipeline/longshot';
import { generateChallenge } from '@/lib/pipeline/challenge';
import { parseSport } from '@/lib/engine/types';
import { gradePending } from '@/lib/pipeline/grade';
import { errText, setState } from '@/lib/db';
import { headers } from 'next/headers';
import { setupStripe, stripeMode } from '@/lib/stripe';

/** standard = trial/paid as normal, comped = free access, banned = no access. */
export async function setAccess(formData: FormData) {
  await requireAdmin();
  const id = String(formData.get('id') ?? '');
  const access = String(formData.get('access') ?? '');
  if (!id || !['standard', 'comped', 'banned'].includes(access)) return;
  await supabaseAdmin().from('profiles').update({ access }).eq('id', id);
  revalidatePath('/admin');
}

/** Pre-approve an email: free access the moment they sign up (or right away if they already have). */
export async function addAllowlist(formData: FormData) {
  await requireAdmin();
  const email = String(formData.get('email') ?? '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return;
  const sb = supabaseAdmin();
  await sb.from('allowlist').upsert({ email, note: String(formData.get('note') ?? '') || null });
  await sb.from('profiles').update({ access: 'comped' }).eq('email', email).neq('access', 'banned');
  revalidatePath('/admin');
}

export async function removeAllowlist(formData: FormData) {
  await requireAdmin();
  const email = String(formData.get('email') ?? '');
  const sb = supabaseAdmin();
  await sb.from('allowlist').delete().eq('email', email);
  await sb.from('profiles').update({ access: 'standard' }).eq('email', email).eq('access', 'comped');
  revalidatePath('/admin');
}

export async function runGenerate(formData: FormData) {
  await requireAdmin();
  if (formData.get('sport') === 'longshot') {
    try {
      await generateLongshot({ replace: true });
    } catch (e) {
      await setState('last_generate_longshot', { at: new Date().toISOString(), errors: [errText(e)] });
    }
    revalidatePath('/admin');
    revalidatePath('/picks');
    return;
  }
  if (formData.get('sport') === 'challenge' || formData.get('sport') === 'ladder_nba') {
    const ladder = formData.get('sport') === 'ladder_nba' ? 'nba' : 'daily';
    try {
      await generateChallenge({ replace: true, ladder });
    } catch (e) {
      await setState(ladder === 'nba' ? 'last_generate_ladder_nba' : 'last_generate_challenge', { at: new Date().toISOString(), errors: [errText(e)] });
    }
    revalidatePath('/admin');
    revalidatePath('/picks');
    return;
  }
  const sport = parseSport(formData.get('sport'));
  try {
    if (sport === 'mix') await generateMix();
    else if (sport === 'mma') await generateMma();
    else await generateSlate(sport);
  } catch (e) {
    await setState(`last_generate_${sport}`, { at: new Date().toISOString(), errors: [errText(e)] });
  }
  revalidatePath('/admin');
  revalidatePath('/picks');
}

export async function runGrade() {
  await requireAdmin();
  try {
    await gradePending();
  } catch (e) {
    await setState('last_grade', { at: new Date().toISOString(), errors: [errText(e)] });
  }
  revalidatePath('/admin');
  revalidatePath('/record');
}

/** Creates (or re-checks) the Stripe plans, webhook and customer portal for the current key. */
export async function runStripeSetup() {
  await requireAdmin();
  const h = await headers();
  const host = h.get('x-forwarded-host') ?? h.get('host');
  const proto = h.get('x-forwarded-proto') ?? 'https';
  try {
    await setupStripe(`${proto}://${host}`);
  } catch (e) {
    await setState(`stripe_setup_${stripeMode()}`, { at: new Date().toISOString(), errors: [errText(e)] });
  }
  revalidatePath('/admin');
}

/** The referrer has been paid everything they're owed. */
export async function referralsPaidOut(formData: FormData) {
  await requireAdmin();
  const id = String(formData.get('id') ?? '');
  if (id) await markReferralsPaidOut(id);
  revalidatePath('/admin');
}
