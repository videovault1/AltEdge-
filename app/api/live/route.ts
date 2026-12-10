import { NextResponse } from 'next/server';
import { apiViewer } from '@/lib/auth';
import { getLiveGame, type LiveGame } from '@/lib/data/live';
import { mapLimit } from '@/lib/data/http';
import { parseSport, type Sport } from '@/lib/engine/types';

export const dynamic = 'force-dynamic';

/** GET /api/live?sport=nba&events=401937103,401937104 → live status, scores and box scores for those games. */
export async function GET(req: Request) {
  const viewer = await apiViewer();
  if (!viewer) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const url = new URL(req.url);
  const sport = parseSport(url.searchParams.get('sport'), false) as Sport;
  const ids = [...new Set((url.searchParams.get('events') ?? '').split(',').map((s) => s.trim()).filter((s) => /^\d{5,12}$/.test(s)))].slice(0, 16);
  const games: Record<string, LiveGame> = {};
  await mapLimit(ids, 4, async (id) => {
    try {
      games[id] = await getLiveGame(sport, id);
    } catch {
      /* skip a game ESPN didn't answer for; the next poll retries */
    }
  });
  return NextResponse.json({ at: new Date().toISOString(), games }, { headers: { 'cache-control': 'private, max-age=10' } });
}
