import { NextResponse } from 'next/server';
import { getViewer } from '@/lib/auth';
import { HANDLE_RE } from '@/lib/social';
import { supabaseAdmin } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const v = await getViewer();
  if (!v || !v.termsOk || v.access === 'banned') return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { handle?: string; displayName?: string; bio?: string };
  const handle = (body.handle ?? '').trim().toLowerCase();
  if (!HANDLE_RE.test(handle)) return NextResponse.json({ error: 'Username: 3-20 letters, numbers or underscores.' }, { status: 400 });
  const sb = supabaseAdmin();
  const { data: taken } = await sb.from('profiles').select('id').eq('handle', handle).neq('id', v.userId).maybeSingle();
  if (taken) return NextResponse.json({ error: 'That username is taken.' }, { status: 409 });
  const { error } = await sb
    .from('profiles')
    .update({
      handle,
      display_name: (body.displayName ?? '').trim().slice(0, 40) || handle,
      bio: (body.bio ?? '').trim().slice(0, 280) || null,
    })
    .eq('id', v.userId);
  if (error) return NextResponse.json({ error: 'Could not save.' }, { status: 500 });
  return NextResponse.json({ ok: true, handle });
}
