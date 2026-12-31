import { redirect } from 'next/navigation';
import { cache } from 'react';
import { supabaseAdmin, supabaseServer } from './supabase/server';
import { TERMS_VERSION } from './config';
import { accessOf, type AccessKind, type Profile } from './access';

export { accessOf, trialLabel, type AccessKind, type Profile } from './access';

export interface Viewer {
  userId: string;
  email: string;
  profile: Profile;
  isAdmin: boolean;
  access: AccessKind;
  hasAccess: boolean;
  termsOk: boolean;
  trialMsLeft: number;
}

export function adminEmails(): string[] {
  return (process.env.ADMIN_EMAILS ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * Who is signed in, from the session's signed token checked locally against the project's public keys (no
 * round trip to the auth server; falls back to asking it). Returns null when signed out.
 */
async function sessionUser(): Promise<{ id: string; email: string } | null> {
  const sb = await supabaseServer();
  try {
    const { data } = await sb.auth.getClaims();
    const claims = data?.claims as { sub?: string; email?: string } | undefined;
    if (claims?.sub && claims.email) return { id: claims.sub, email: claims.email };
  } catch {
    /* fall through to the auth server */
  }
  const {
    data: { user },
  } = await sb.auth.getUser();
  return user ? { id: user.id, email: user.email ?? '' } : null;
}

/**
 * The signed-in user and their access. Creates the profile if the sign-up trigger missed it. Memoized per request,
 * so the layout, the page and their parts share one lookup.
 */
export const getViewer = cache(async function getViewer(): Promise<Viewer | null> {
  const user = await sessionUser();
  if (!user) return null;
  const email = user.email.toLowerCase();
  const isAdmin = adminEmails().includes(email);
  const admin = supabaseAdmin();

  let { data: profile } = await admin.from('profiles').select('*').eq('id', user.id).maybeSingle<Profile>();
  if (!profile) {
    const handle = `user${user.id.replace(/-/g, '').slice(0, 8)}`;
    const { data } = await admin
      .from('profiles')
      .upsert({ id: user.id, email, handle, display_name: handle, access: isAdmin ? 'comped' : 'standard' })
      .select('*')
      .single<Profile>();
    profile = data;
  } else if (isAdmin && profile.access !== 'comped') {
    await admin.from('profiles').update({ access: 'comped' }).eq('id', user.id);
    profile = { ...profile, access: 'comped' };
  }
  if (!profile) return null;
  const { kind, trialMsLeft } = accessOf(profile, isAdmin);
  return {
    userId: user.id,
    email,
    profile,
    isAdmin,
    access: kind,
    hasAccess: kind !== 'expired' && kind !== 'banned',
    termsOk: profile.terms_version === TERMS_VERSION && !!profile.age_confirmed_at,
    trialMsLeft,
  };
});

/** Signed in (any access level). */
export async function requireUser(): Promise<Viewer> {
  const v = await getViewer();
  if (!v) redirect('/login');
  if (!v.termsOk) redirect('/accept');
  return v;
}

/** Signed in, terms accepted, and on trial / paid / comped. */
export async function requireAccess(): Promise<Viewer> {
  const v = await requireUser();
  if (!v.hasAccess) redirect('/subscribe');
  return v;
}

export async function requireAdmin(): Promise<Viewer> {
  const v = await requireAccess();
  if (!v.isAdmin) redirect('/picks');
  return v;
}

/** For API routes: the viewer if they currently have access, else null. */
export async function apiViewer(): Promise<Viewer | null> {
  const v = await getViewer();
  return v && v.hasAccess && v.termsOk ? v : null;
}

