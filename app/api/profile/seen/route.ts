import { NextResponse } from 'next/server';
import { getViewer } from '@/lib/auth';
import { UPDATES } from '@/lib/changelog';
import { supabaseAdmin } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

/** POST — the member dismissed "What's new": don't show those updates again on any device. */
export async function POST() {
  const v = await getViewer();
  if (!v) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const latest = UPDATES[0]?.at ?? new Date().toISOString();
  await supabaseAdmin().from('profiles').update({ seen_update: latest }).eq('id', v.userId);
  return NextResponse.json({ ok: true });
}
