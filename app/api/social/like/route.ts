import { NextResponse } from 'next/server';
import { apiViewer } from '@/lib/auth';
import { supabaseAdmin } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const v = await apiViewer();
  if (!v) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const { postId } = (await req.json().catch(() => ({}))) as { postId?: string };
  if (!postId) return NextResponse.json({ error: 'postId required' }, { status: 400 });
  const sb = supabaseAdmin();
  const { data: existing } = await sb.from('likes').select('post_id').eq('post_id', postId).eq('user_id', v.userId).maybeSingle();
  if (existing) await sb.from('likes').delete().eq('post_id', postId).eq('user_id', v.userId);
  else await sb.from('likes').insert({ post_id: postId, user_id: v.userId });
  const { data: all } = await sb.from('likes').select('user_id').eq('post_id', postId);
  return NextResponse.json({ liked: !existing, count: (all ?? []).length });
}
