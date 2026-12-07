import { NextResponse } from 'next/server';
import { apiViewer } from '@/lib/auth';
import { supabaseAdmin } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const v = await apiViewer();
  if (!v) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const { userId } = (await req.json().catch(() => ({}))) as { userId?: string };
  if (!userId || userId === v.userId) return NextResponse.json({ error: 'bad request' }, { status: 400 });
  const sb = supabaseAdmin();
  const { data: existing } = await sb.from('follows').select('followee_id').eq('follower_id', v.userId).eq('followee_id', userId).maybeSingle();
  if (existing) await sb.from('follows').delete().eq('follower_id', v.userId).eq('followee_id', userId);
  else await sb.from('follows').insert({ follower_id: v.userId, followee_id: userId });
  const { data: all } = await sb.from('follows').select('follower_id').eq('followee_id', userId);
  return NextResponse.json({ following: !existing, followers: (all ?? []).length });
}
