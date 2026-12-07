'use server';
import { redirect } from 'next/navigation';
import { getViewer } from '@/lib/auth';
import { TERMS_VERSION } from '@/lib/config';
import { supabaseAdmin } from '@/lib/supabase/server';

export async function acceptTerms(formData: FormData) {
  const v = await getViewer();
  if (!v) redirect('/login');
  if (formData.get('age') !== 'on' || formData.get('terms') !== 'on') redirect('/accept?missing=1');
  const now = new Date().toISOString();
  await supabaseAdmin().from('profiles').update({ terms_version: TERMS_VERSION, terms_accepted_at: now, age_confirmed_at: now }).eq('id', v.userId);
  redirect('/picks');
}
