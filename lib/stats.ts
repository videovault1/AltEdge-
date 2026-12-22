// A member's own numbers, all time: from the bets they tracked (Build, slip, AI) and their own Challenge picks.
import { americanToDecimal } from './engine/math';
import { supabaseAdmin } from './supabase/server';

export interface Split {
  label: string;
  hits: number;
  total: number;
}

export interface MemberStats {
  tickets: { won: number; lost: number; push: number; pending: number };
  /** Units won or lost at 1 unit a ticket. */
  units: number;
  bestHit: { odds: number; legs: number; date: string } | null;
  streak: { current: number; best: number };
  last30: { won: number; lost: number };
  bySport: Split[];
  byType: Split[];
  legs: { hits: number; total: number };
}

const SPORT: Record<string, string> = { nba: 'NBA', nfl: 'NFL', nhl: 'NHL', mma: 'UFC / MMA' };

function betType(l: { subject_type: string; stat_key: string; side: string }): string {
  if (l.subject_type === 'player') return l.side === 'Under' ? 'Player unders' : 'Player overs';
  if (l.stat_key === 'game_points') return 'Game totals';
  if (l.stat_key === 'team_points') return 'Team totals';
  if (l.stat_key === 'margin') return 'Spreads and moneylines';
  return 'Other';
}

export async function getMemberStats(userId: string): Promise<MemberStats> {
  const { data } = await supabaseAdmin()
    .from('tickets')
    .select('status, american_odds, settled_decimal, decimal_odds, slate_date, tracked, source, legs(sport, subject_type, stat_key, side, result, price)')
    .eq('user_id', userId)
    .in('source', ['tailored', 'challenge_mine'])
    .order('slate_date', { ascending: true })
    .limit(2000);
  const rows = ((data ?? []) as {
    status: string;
    american_odds: number;
    settled_decimal: number | null;
    decimal_odds: number;
    slate_date: string;
    tracked: boolean | null;
    source: string;
    legs: { sport: string; subject_type: string; stat_key: string; side: string; result: string; price: number }[];
  }[]).filter((t) => t.source === 'challenge_mine' || t.tracked !== false);

  const s: MemberStats = {
    tickets: { won: 0, lost: 0, push: 0, pending: 0 },
    units: 0,
    bestHit: null,
    streak: { current: 0, best: 0 },
    last30: { won: 0, lost: 0 },
    bySport: [],
    byType: [],
    legs: { hits: 0, total: 0 },
  };
  const since30 = new Date(Date.now() - 30 * 86400e3).toISOString().slice(0, 10);
  const sport = new Map<string, Split>();
  const type = new Map<string, Split>();
  let run = 0;
  for (const t of rows) {
    if (t.status === 'won' || t.status === 'lost' || t.status === 'push') s.tickets[t.status]++;
    else s.tickets.pending++;
    if (t.status === 'won') {
      const dec = Number(t.settled_decimal ?? t.decimal_odds) || americanToDecimal(t.american_odds);
      s.units += dec - 1;
      run++;
      s.streak.best = Math.max(s.streak.best, run);
      if (!s.bestHit || t.american_odds > s.bestHit.odds) s.bestHit = { odds: t.american_odds, legs: t.legs.length, date: t.slate_date };
      if (t.slate_date >= since30) s.last30.won++;
    } else if (t.status === 'lost') {
      s.units -= 1;
      run = 0;
      if (t.slate_date >= since30) s.last30.lost++;
    }
    for (const l of t.legs ?? []) {
      if (l.result !== 'won' && l.result !== 'lost') continue;
      const hit = l.result === 'won' ? 1 : 0;
      s.legs.hits += hit;
      s.legs.total++;
      for (const [map, key] of [
        [sport, SPORT[l.sport] ?? l.sport.toUpperCase()],
        [type, betType(l)],
      ] as const) {
        const cur = map.get(key) ?? { label: key, hits: 0, total: 0 };
        cur.hits += hit;
        cur.total++;
        map.set(key, cur);
      }
    }
  }
  s.streak.current = run;
  s.units = Math.round(s.units * 100) / 100;
  s.bySport = [...sport.values()].sort((a, b) => b.total - a.total);
  s.byType = [...type.values()].sort((a, b) => b.total - a.total);
  return s;
}
