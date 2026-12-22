// Plus Money Play: one 4-6 leg ticket a day paying +5000 or more, built from the lines most likely to hit at
// plus money across the NBA, NFL and NHL. Game totals first, then team totals, spreads and player props.
import { compatible, makeTicket } from './tiers';
import { americanToDecimal } from './math';
import type { CandidateLeg, Ticket } from './types';

export const LONGSHOT = {
  minDecimal: 51, // +5000
  maxDecimal: 400,
  minLegs: 4,
  maxLegs: 6,
  /** Each leg pays plus money, up to +350. */
  minPrice: 100,
  maxPrice: 350,
  /** Only legs we think are at least fairly priced: the reason the ticket has a real chance. */
  minEdge: -0.01,
  minLegProb: 0.24,
  leadMs: 15 * 60e3,
  pool: 60,
  beam: 500,
};

/** Game totals first, then team totals, spreads / moneylines, then player props. */
const TYPE_BONUS: Record<string, number> = { game_points: 0.05, team_points: 0.03, margin: 0.015 };
export const typeBonus = (l: CandidateLeg) => (l.subjectType === 'player' ? 0 : (TYPE_BONUS[l.statKey] ?? 0));

export function longshotEligible(l: CandidateLeg, now = Date.now()): boolean {
  if (l.sport === 'mma' || l.pricing !== 'book') return false;
  if (l.price < LONGSHOT.minPrice || l.price > LONGSHOT.maxPrice) return false;
  if (l.modelProb < LONGSHOT.minLegProb || l.edge < LONGSHOT.minEdge) return false;
  return new Date(l.commenceTime).getTime() > now + LONGSHOT.leadMs;
}

interface State {
  legs: CandidateLeg[];
  logp: number;
  logd: number;
  bonus: number;
  last: number;
}

/**
 * The most likely 4-6 leg combination paying +5000 or more: one leg per game, ranked by combined hit chance with
 * a nudge toward game totals (beam search over the best plus-money legs).
 */
export function pickLongshot(pool: CandidateLeg[], now = Date.now()): { legs: CandidateLeg[]; prob: number; decimal: number } | undefined {
  const cand = pool
    .filter((l) => longshotEligible(l, now))
    .sort((a, b) => b.modelProb + 0.5 * b.edge + typeBonus(b) - (a.modelProb + 0.5 * a.edge + typeBonus(a)))
    .slice(0, LONGSHOT.pool);
  if (cand.length < LONGSHOT.minLegs) return undefined;
  const score = (s: State) => s.logp + 2 * s.bonus;
  // Beam order: probability plus payout earned toward the +5000 target (so fewer, better-priced legs survive
  // alongside many short ones); past the target only probability counts.
  const target = Math.log(LONGSHOT.minDecimal);
  const key = (s: State) => s.logp + Math.min(s.logd, target) + 2 * s.bonus;
  let beam: State[] = [{ legs: [], logp: 0, logd: 0, bonus: 0, last: -1 }];
  let best: State | undefined;
  for (let depth = 1; depth <= LONGSHOT.maxLegs; depth++) {
    const next: State[] = [];
    for (const s of beam) {
      for (let j = s.last + 1; j < cand.length; j++) {
        const l = cand[j];
        if (s.legs.some((x) => x.oddsEventId === l.oddsEventId)) continue;
        if (!compatible(s.legs, l, { maxPerGame: 1, maxPerPlayer: 1 })) continue;
        next.push({
          legs: [...s.legs, l],
          logp: s.logp + Math.log(l.modelProb),
          logd: s.logd + Math.log(americanToDecimal(l.price)),
          bonus: s.bonus + typeBonus(l),
          last: j,
        });
      }
    }
    next.sort((a, b) => key(b) - key(a));
    beam = next.slice(0, LONGSHOT.beam);
    if (depth >= LONGSHOT.minLegs) {
      for (const s of beam) {
        const d = Math.exp(s.logd);
        if (d >= LONGSHOT.minDecimal && d <= LONGSHOT.maxDecimal && (!best || score(s) > score(best))) best = s;
      }
    }
    if (!beam.length) break;
  }
  if (!best) return undefined;
  return { legs: best.legs, prob: Math.exp(best.logp), decimal: Math.exp(best.logd) };
}

export function longshotTicket(pick: { legs: CandidateLeg[] }): Ticket {
  const sports = new Set(pick.legs.map((l) => l.sport));
  const t = makeTicket(sports.size === 1 ? [...sports][0] : 'mix', 'very_risky', 1, pick.legs);
  return { ...t, style: 'best' };
}
