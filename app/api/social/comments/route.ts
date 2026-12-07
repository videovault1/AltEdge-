import { NextResponse } from 'next/server';
import { apiViewer } from '@/lib/auth';
import { getComments } from '@/lib/social';
import { supabaseAdmin } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const v = await apiViewer();
  if (!v) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const postId = new URL(req.url).searchParams.get('post') ?? '';
  return NextResponse.json({ comments: await getComments(postId, v.userId), isAdmin: v.isAdmin });
}

export async function POST(req: Request) {
  const v = await apiViewer();
  if (!v) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const { postId, body } = (await req.json().catch(() => ({}))) as { postId?: string; body?: string };
  const text = (body ?? '').trim().slice(0, 500);
  if (!postId || !text) return NextResponse.json({ error: 'Write something first.' }, { status: 400 });
  const sb = supabaseAdmin();
  const { error } = await sb.from('comments').insert({ post_id: postId, user_id: v.userId, body: text });
  if (error) return NextResponse.json({ error: 'Could not comment.' }, { status: 500 });
  return NextResponse.json({ comments: await getComments(postId, v.userId) });
}

/** Comment author, the post's author, or an admin can remove a comment. */
export async function DELETE(req: Request) {
  const v = await apiViewer();
  if (!v) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const id = new URL(req.url).searchParams.get('id') ?? '';
  const sb = supabaseAdmin();
  const { data: c } = await sb
    .from('comments')
    .select('id, user_id, post_id, post:posts(user_id)')
    .eq('id', id)
    .maybeSingle<{ id: string; user_id: string; post_id: string; post: { user_id: string } | null }>();
  if (!c) return NextResponse.json({ error: 'not found' }, { status: 404 });
  if (!v.isAdmin && c.user_id !== v.userId && c.post?.user_id !== v.userId) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  await sb.from('comments').delete().eq('id', id);
  return NextResponse.json({ comments: await getComments(c.post_id, v.userId) });
}
