import { NextResponse } from 'next/server';
import { apiViewer } from '@/lib/auth';
import { getPool, saveTailored } from '@/lib/db';
import { buildCustomTicket, type CustomRequest } from '@/lib/engine/tiers';
import { ticketFromEngine } from '@/lib/view';
import { parseSport, SPORT_LABEL } from '@/lib/engine/types';
import { bookByKey } from '@/lib/books';
import { poolAtBook } from '@/lib/engine/books';
import { buildQuota, limitMessage, recordBuild } from '@/lib/limits';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const viewer = await apiViewer();
  if (!viewer) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { sport?: string; request?: CustomRequest };
  // 20 custom builds in any 24 hours, unless on the 6-month or yearly plan.
  const quota = await buildQuota(viewer);
  if (!quota.unlimited && quota.left <= 0) {
    return NextResponse.json({ error: limitMessage(quota), limit: true, resetAt: quota.resetAt }, { status: 429 });
  }
  const sport = parseSport(body.sport);
  const request: CustomRequest = { ...(body.request ?? { legs: 3 }), legs: Math.min(15, Math.max(1, Number(body.request?.legs ?? 3))) };
  const { legs: all, slateDate } = await getPool(sport);
  if (!all.length) return NextResponse.json({ error: `No ${SPORT_LABEL[sport]} lines analysed yet today.` }, { status: 404 });
  // Only lines the member's app carries, at its prices.
  const book = bookByKey(viewer.profile.sportsbook);
  const pool = poolAtBook(all, book);
  if (!pool.length) return NextResponse.json({ error: `None of today's ${SPORT_LABEL[sport]} lines are on ${book?.name} yet.` }, { status: 404 });
  const ticket = buildCustomTicket(sport, pool, request);
  if (!ticket) {
    return NextResponse.json({ error: 'Nothing matches those filters today. Loosen the streak, odds range or line types.' }, { status: 404 });
  }
  // Saved as a draft: it counts on the member's record only if they tap Track.
  const { id, tracked } = await saveTailored(viewer.userId, ticket, 'builder', request);
  await recordBuild(viewer.userId, 'builder').catch(() => null);
  return NextResponse.json({
    ticket: ticketFromEngine(ticket, id, tracked),
    slateDate,
    short: ticket.legs.length < request.legs,
    buildsLeft: quota.unlimited ? null : quota.left - 1,
  });
}
