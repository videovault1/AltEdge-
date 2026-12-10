import { NextResponse } from 'next/server';
import { apiViewer } from '@/lib/auth';
import { trackTicket } from '@/lib/db';

export const dynamic = 'force-dynamic';

/** The member approves one of their built tickets for their record ("Track this bet"). */
export async function POST(req: Request) {
  const v = await apiViewer();
  if (!v) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { ticketId?: string };
  const r = await trackTicket(v.userId, String(body.ticketId ?? ''));
  if ('error' in r) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ tracked: true });
}
