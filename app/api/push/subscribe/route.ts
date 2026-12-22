import { NextResponse } from 'next/server';
import { getViewer } from '@/lib/auth';
import { supabaseAdmin } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

const okEndpoint = (u: unknown): u is string => typeof u === 'string' && /^https:\/\/[^\s]{10,800}$/.test(u);

/** POST { endpoint } — this device wants notifications. DELETE { endpoint } — it doesn't anymore. */
export async function POST(req: Request) {
  const v = await getViewer();
  if (!v) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const { endpoint } = (await req.json().catch(() => ({}))) as { endpoint?: unknown };
  if (!okEndpoint(endpoint)) return NextResponse.json({ error: 'Bad subscription.' }, { status: 400 });
  const { error } = await supabaseAdmin().from('push_subscriptions').upsert({ user_id: v.userId, endpoint }, { onConflict: 'endpoint' });
  if (error) return NextResponse.json({ error: 'Could not save. Try again.' }, { status: 500 });
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: Request) {
  const v = await getViewer();
  if (!v) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const { endpoint } = (await req.json().catch(() => ({}))) as { endpoint?: unknown };
  if (okEndpoint(endpoint)) await supabaseAdmin().from('push_subscriptions').delete().eq('endpoint', endpoint).eq('user_id', v.userId);
  return NextResponse.json({ ok: true });
}
