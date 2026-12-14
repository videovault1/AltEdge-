import { NextResponse } from 'next/server';
import { apiViewer } from '@/lib/auth';
import { getPool } from '@/lib/db';
import { filterPool, ladderFor, streakBoard, type CustomRequest, type StreakSort } from '@/lib/engine/tiers';
import { legFromCandidate } from '@/lib/view';
import { parseSport } from '@/lib/engine/types';
import { bookByKey } from '@/lib/books';
import { poolAtBook } from '@/lib/engine/books';

export const dynamic = 'force-dynamic';

/** GET /api/lines?sport=nba&mode=streaks|ladder|search&q={json filters}&subject=&stat= */
export async function GET(req: Request) {
  const viewer = await apiViewer();
  if (!viewer) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const url = new URL(req.url);
  const sport = parseSport(url.searchParams.get('sport'));
  const mode = url.searchParams.get('mode') ?? 'streaks';
  let filters: Partial<CustomRequest> = {};
  try {
    filters = JSON.parse(url.searchParams.get('q') ?? '{}');
  } catch {
    filters = {};
  }
  const { legs: all, slateDate, generatedAt } = await getPool(sport);
  // Only lines the member's app carries, at its prices.
  const book = bookByKey(viewer.profile.sportsbook);
  const pool = poolAtBook(all, book);
  const meta = { slateDate, generatedAt, total: pool.length, book: book?.name ?? null };

  if (mode === 'ladder') {
    const subject = url.searchParams.get('subject') ?? '';
    const stat = url.searchParams.get('stat') ?? '';
    return NextResponse.json({ ...meta, ladder: ladderFor(pool, subject, stat).map(legFromCandidate) });
  }
  if (mode === 'search') {
    const legs = filterPool(pool, filters)
      .filter((l) => l.edge > 0)
      .sort((a, b) => b.modelProb + b.edge - (a.modelProb + a.edge))
      .slice(0, 50);
    return NextResponse.json({ ...meta, legs: legs.map(legFromCandidate) });
  }
  const SORTS: StreakSort[] = ['smart', 'streak', 'payout', 'safest', 'value'];
  const sortParam = url.searchParams.get('sort') as StreakSort | null;
  const sort: StreakSort = sortParam && SORTS.includes(sortParam) ? sortParam : 'smart';
  const items = streakBoard(pool, filters, 60, sort).map((s) => ({
    key: s.key,
    subject: s.subject,
    statKey: s.statKey,
    side: s.side,
    streak: s.streak,
    matchup: s.matchup,
    best: legFromCandidate(s.best),
    safest: legFromCandidate(s.safest),
    main: s.main ? legFromCandidate(s.main) : null,
  }));
  return NextResponse.json({ ...meta, items });
}
