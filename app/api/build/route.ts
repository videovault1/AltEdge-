import { NextResponse } from 'next/server';
import { apiViewer } from '@/lib/auth';
import { getPool, saveTailored } from '@/lib/db';
import { buildCustomTicket, type CustomRequest } from '@/lib/engine/tiers';
import { ticketFromEngine } from '@/lib/view';
import type { Sport } from '@/lib/engine/types';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const viewer = await apiViewer();
  if (!viewer) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { sport?: Sport; request?: CustomRequest };
  const sport: Sport = body.sport === 'nfl' ? 'nfl' : 'nba';
  const request: CustomRequest = { ...(body.request ?? { legs: 3 }), legs: Math.min(15, Math.max(1, Number(body.request?.legs ?? 3))) };
  const { legs: pool, slateDate } = await getPool(sport);
  if (!pool.length) return NextResponse.json({ error: `No ${sport.toUpperCase()} lines analysed yet today.` }, { status: 404 });
  const ticket = buildCustomTicket(sport, pool, request);
  if (!ticket) {
    return NextResponse.json({ error: 'Nothing matches those filters with a positive edge. Loosen the streak, odds range or line types.' }, { status: 404 });
  }
  const id = await saveTailored(viewer.userId, ticket, 'builder', request);
  return NextResponse.json({ ticket: ticketFromEngine(ticket, id), slateDate, short: ticket.legs.length < request.legs });
}
