import { NextResponse } from 'next/server';
import { apiViewer } from '@/lib/auth';
import { bookByKey } from '@/lib/books';
import { getPool, saveMyChallenge } from '@/lib/db';
import { getMyChallenge } from '@/lib/challenge';
import { poolAtBook } from '@/lib/engine/books';
import { customTicket } from '@/lib/engine/challenge';
import { etDate } from '@/lib/time';

export const dynamic = 'force-dynamic';

/** POST { legIds: string[] } — lock in the member's own Challenge pick for today (1-3 lines, each -500 or shorter). */
export async function POST(req: Request) {
  const v = await apiViewer();
  if (!v) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { legIds?: unknown };
  const ids = Array.isArray(body.legIds) ? body.legIds.filter((x): x is string => typeof x === 'string').slice(0, 5) : [];
  const mine = await getMyChallenge(v.userId);
  if (!mine || mine.mode !== 'custom') return NextResponse.json({ error: 'Start a run with your own picks first.' }, { status: 400 });
  if (mine.run.status === 'lost') return NextResponse.json({ error: 'This run is over. Start a new one to keep going.' }, { status: 400 });
  const today = etDate();
  if (mine.startedOn > today) return NextResponse.json({ error: 'Your run starts tomorrow.' }, { status: 400 });

  // Today's lines on the member's app, at its prices.
  const book = bookByKey(v.profile.sportsbook);
  const pool = poolAtBook((await getPool('mix', true)).legs, book).filter((l) => etDate(new Date(l.commenceTime)) === today);
  const legs = ids.map((id) => pool.find((l) => l.id === id)).filter((l) => !!l);
  if (legs.length !== ids.length) return NextResponse.json({ error: `A line you picked isn't available${book ? ` on ${book.name}` : ''} anymore.` }, { status: 400 });
  const t = customTicket(legs);
  if ('error' in t) return NextResponse.json({ error: t.error }, { status: 400 });
  const saved = await saveMyChallenge(v.userId, mine.runId, today, t, pool);
  if ('error' in saved) return NextResponse.json({ error: saved.error }, { status: 400 });
  return NextResponse.json({ ok: true, id: saved.id });
}
