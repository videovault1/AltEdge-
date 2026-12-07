import { redirect } from 'next/navigation';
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

/** The signed-in user and their access. Creates the profile if the sign-up trigger missed it. */
export async function getViewer(): Promise<Viewer | null> {
  const sb = await supabaseServer();
  const {
    data: { user },
  } = await sb.auth.getUser();
  if (!user) return null;
  const email = (user.email ?? '').toLowerCase();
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
}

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

