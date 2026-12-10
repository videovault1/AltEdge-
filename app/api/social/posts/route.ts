import { NextResponse } from 'next/server';
import { apiViewer } from '@/lib/auth';
import { supabaseAdmin } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

/** Share one of your own app-built tickets. Only before any of its games start. */
export async function POST(req: Request) {
  const v = await apiViewer();
  if (!v) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { ticketId?: string; caption?: string };
  const caption = (body.caption ?? '').trim().slice(0, 500) || null;
  const sb = supabaseAdmin();
  const { data: ticket } = await sb
    .from('tickets')
    .select('id, user_id, source, legs(commence_time)')
    .eq('id', body.ticketId ?? '')
    .maybeSingle<{ id: string; user_id: string; source: string; legs: { commence_time: string }[] }>();
  // Only picks this member built inside the app. Nothing imported, no official picks.
  if (!ticket || ticket.source !== 'tailored' || ticket.user_id !== v.userId) {
    return NextResponse.json({ error: 'You can only post picks you built in the app.' }, { status: 403 });
  }
  if (!ticket.legs.length || ticket.legs.some((l) => new Date(l.commence_time).getTime() <= Date.now())) {
    return NextResponse.json({ error: 'Picks can only be posted before their games start.' }, { status: 400 });
  }
  const { data, error } = await sb.from('posts').insert({ user_id: v.userId, ticket_id: ticket.id, caption }).select('id').single();
  if (error) {
    const dup = String(error.code) === '23505';
    return NextResponse.json({ error: dup ? 'Already posted.' : 'Could not post.' }, { status: dup ? 409 : 500 });
  }
  // A posted pick is graded in public, so it goes on the member's record too.
  await sb.from('tickets').update({ tracked: true }).eq('id', ticket.id);
  return NextResponse.json({ id: data!.id });
}

/** Authors can delete only before the first game starts (no hiding losses). Admins can always remove. */
export async function DELETE(req: Request) {
  const v = await apiViewer();
  if (!v) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const id = new URL(req.url).searchParams.get('id') ?? '';
  const sb = supabaseAdmin();
  const { data: post } = await sb
    .from('posts')
    .select('id, user_id, ticket:tickets(legs(commence_time))')
    .eq('id', id)
    .maybeSingle<{ id: string; user_id: string; ticket: { legs: { commence_time: string }[] } | null }>();
  if (!post) return NextResponse.json({ error: 'not found' }, { status: 404 });
  const started = (post.ticket?.legs ?? []).some((l) => new Date(l.commence_time).getTime() <= Date.now());
  if (!v.isAdmin && (post.user_id !== v.userId || started)) {
    return NextResponse.json({ error: started ? 'Posts lock once a game starts.' : 'Not yours.' }, { status: 403 });
  }
  await sb.from('posts').delete().eq('id', id);
  return NextResponse.json({ deleted: true });
}
