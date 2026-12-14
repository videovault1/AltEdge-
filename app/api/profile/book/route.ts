import { NextResponse } from 'next/server';
import { apiViewer } from '@/lib/auth';
import { bookByKey } from '@/lib/books';
import { setSportsbook } from '@/lib/db';

export const dynamic = 'force-dynamic';

/** POST { book: 'hardrock' | null } — the app the member bets on. Change it any time. */
export async function POST(req: Request) {
  const v = await apiViewer();
  if (!v) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { book?: string | null };
  const book = body.book ? bookByKey(body.book) : null;
  if (body.book && !book) return NextResponse.json({ error: 'Unknown sportsbook.' }, { status: 400 });
  try {
    await setSportsbook(v.userId, book?.key ?? null);
  } catch {
    return NextResponse.json({ error: 'Could not save. Try again.' }, { status: 500 });
  }
  return NextResponse.json({ ok: true, book: book?.key ?? null });
}
