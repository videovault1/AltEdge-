// The daily Challenge: each day, the safest play the board offers at about -500, one or two legs.
// Winnings ride day to day; a loss starts the run over. Goals sit at 10, 20 and 30 straight wins.
//
// Only bets an injury can't sink: spreads, moneylines, team and game totals, and player unders
// (a player who sits voids the bet, one who leaves early stays under).
import type { CandidateLeg, Ticket } from './types';
import { americanToDecimal } from './math';
import { compatible, makeTicket, TIERS } from './tiers';

export const CHALLENGE = {
  /** About -500 for the day (1.2x). */
  dailyDecimal: 1.2,
  /** Combined price window: about -590 to -400. Widened once if the board is thin. */
  minDecimal: 1.17,
  maxDecimal: 1.25,
  widenedMin: 1.15,
  widenedMax: 1.3,
  /** Every leg must be at least this likely (market-anchored) and not badly overpriced. */
  minLegProb: 0.72,
  minEdge: -0.03,
  /** Games must start at least this long after the pick is made. */
  leadMs: 15 * 60e3,
  /**
   * A pair has to beat a single by more than this: a parlay compounds the book's margin and any
   * model error, and research found no bet type safer than a straight -500 at the same price.
   */
  pairPenalty: 0.01,
  /** Main markets (two-sided, lowest hold, best-studied) get a small nod over alternate rungs. */
  mainBonus: 0.004,
  goals: [10, 20, 30] as const,
  stakes: [10, 100, 1000] as const,
};

/** Bets an injury can't sink: team and game lines, and player unders. Book-priced only (a real price to bet). */
export function challengeEligible(l: CandidateLeg, now = Date.now()): boolean {
  if (l.sport === 'mma' || l.pricing !== 'book') return false;
  if (new Date(l.commenceTime).getTime() <= now + CHALLENGE.leadMs) return false;
  if (l.modelProb < CHALLENGE.minLegProb || l.edge < CHALLENGE.minEdge) return false;
  if (l.subjectType === 'player') return l.side === 'Under' && l.statKey !== 'anytime_td';
  return true;
}

/**
 * The most likely single leg or pair (different games) whose combined price lands near -500.
 * At a fixed payout, the most likely ticket is also the best value (chance x payout = 1 + edge).
 */
export function pickChallenge(
  pool: CandidateLeg[],
  now = Date.now(),
  isEligible: (l: CandidateLeg, now: number) => boolean = challengeEligible,
): { legs: CandidateLeg[]; prob: number; decimal: number } | undefined {
  const eligible = pool.filter((l) => isEligible(l, now));
  const cfg = { ...TIERS.super_safe, maxPerGame: 1, maxPerPlayer: 1 };
  for (const [lo, hi] of [
    [CHALLENGE.minDecimal, CHALLENGE.maxDecimal],
    [CHALLENGE.widenedMin, CHALLENGE.widenedMax],
  ] as const) {
    let best: { legs: CandidateLeg[]; prob: number; decimal: number; score: number } | undefined;
    const consider = (legs: CandidateLeg[]) => {
      const decimal = legs.reduce((d, l) => d * americanToDecimal(l.price), 1);
      if (decimal < lo || decimal > hi) return;
      const prob = legs.reduce((p, l) => p * l.modelProb, 1);
      const main = legs.filter((l) => l.lineType === 'main').length / legs.length;
      const score = prob - CHALLENGE.pairPenalty * (legs.length - 1) + CHALLENGE.mainBonus * main;
      if (!best || score > best.score + 1e-9 || (Math.abs(score - best.score) <= 1e-9 && decimal > best.decimal)) best = { legs, prob, decimal, score };
    };
    for (const l of eligible) consider([l]);
    // Pairs: two short legs from different games (each about -900 to -1200).
    const short = eligible
      .filter((l) => americanToDecimal(l.price) <= hi / 1.05)
      .sort((a, b) => b.modelProb - a.modelProb)
      .slice(0, 120);
    for (let i = 0; i < short.length; i++) {
      for (let j = i + 1; j < short.length; j++) {
        const a = short[i];
        const b = short[j];
        if (a.oddsEventId === b.oddsEventId || !compatible([a], b, cfg)) continue;
        consider([a, b]);
      }
    }
    if (best) return { legs: best.legs, prob: best.prob, decimal: best.decimal };
  }
  return undefined;
}

/** The Challenge ticket for the day. */
export function challengeTicket(pick: { legs: CandidateLeg[] }): Ticket {
  const sports = new Set(pick.legs.map((l) => l.sport));
  const sport = sports.size === 1 ? [...sports][0] : 'mix';
  return makeTicket(sport, 'super_safe', 1, pick.legs);
}

// ---------- the NBA Unders Ladder ----------

/**
 * The NBA Unders Ladder: the same safest-near--500 pick (1-2 legs), from NBA game total unders, team total
 * unders and spreads only. No player props, so no injury can sink it.
 */
export function nbaLadderEligible(l: CandidateLeg, now = Date.now()): boolean {
  if (l.sport !== 'nba' || l.pricing !== 'book') return false;
  if (new Date(l.commenceTime).getTime() <= now + CHALLENGE.leadMs) return false;
  if (l.modelProb < CHALLENGE.minLegProb || l.edge < CHALLENGE.minEdge) return false;
  if (l.subjectType === 'player') return false;
  if (l.statKey === 'game_points' || l.statKey === 'team_points') return l.side === 'Under';
  return l.statKey === 'margin' && l.line !== 0;
}

// ---------- a member's own picks ----------

/** Own picks: up to 3 lines, each -500 or shorter, same injury-proof bet types, different games. */
export const CUSTOM = { maxLegs: 3, maxPrice: -500, leadMs: 5 * 60e3 };

export function customEligible(l: CandidateLeg, now = Date.now()): boolean {
  if (l.sport === 'mma' || l.pricing !== 'book') return false;
  if (l.price > CUSTOM.maxPrice) return false;
  if (new Date(l.commenceTime).getTime() <= now + CUSTOM.leadMs) return false;
  if (l.subjectType === 'player') return l.side === 'Under' && l.statKey !== 'anytime_td';
  return true;
}

/** A member's own pick for the day, or why it can't be one. */
export function customTicket(legs: CandidateLeg[], now = Date.now()): Ticket | { error: string } {
  if (!legs.length) return { error: 'Pick at least one line.' };
  if (legs.length > CUSTOM.maxLegs) return { error: `Up to ${CUSTOM.maxLegs} lines.` };
  if (legs.some((l) => !customEligible(l, now))) return { error: 'Every line has to be -500 or shorter, not a player over, and not started yet.' };
  if (new Set(legs.map((l) => l.oddsEventId)).size < legs.length) return { error: 'One line per game.' };
  return challengeTicket({ legs });
}

// ---------- the run ----------

export interface ChallengeDay {
  date: string;
  status: 'pending' | 'won' | 'lost' | 'push';
  /** Ticket price as decimal odds, and what it paid once graded (voided legs drop out). */
  decimal: number;
  settledDecimal?: number | null;
  prob?: number;
}

export interface ChallengeRun {
  /** Straight wins in the current run. */
  streak: number;
  /** What $1 has grown to in the current run. */
  multiplier: number;
  runStart?: string;
  best: number;
  wins: number;
  losses: number;
}

/** Walks the days in order: a win multiplies the run, a push carries it, a loss starts over. */
export function challengeRun(days: ChallengeDay[]): ChallengeRun {
  const run: ChallengeRun = { streak: 0, multiplier: 1, best: 0, wins: 0, losses: 0 };
  for (const d of [...days].sort((a, b) => a.date.localeCompare(b.date))) {
    if (d.status === 'won') {
      if (run.streak === 0) run.runStart = d.date;
      run.streak++;
      run.multiplier *= Number(d.settledDecimal ?? d.decimal) || 1;
      run.wins++;
      run.best = Math.max(run.best, run.streak);
    } else if (d.status === 'lost') {
      run.streak = 0;
      run.multiplier = 1;
      run.runStart = undefined;
      run.losses++;
    }
  }
  return run;
}

/** A goal at -500 a day: $10 for 10 days = $61.92. */
export function goalAmount(stake: number, days: number, daily = CHALLENGE.dailyDecimal): number {
  return stake * daily ** days;
}

/** Where the current run lands at a goal if every remaining day hits at -500. */
export function onPace(stake: number, run: ChallengeRun, goalDays: number, daily = CHALLENGE.dailyDecimal): number {
  return stake * run.multiplier * daily ** Math.max(0, goalDays - run.streak);
}

/** Average result of riding n days at a daily win chance p: (1.2p)^n of the stake. Below 1 when the price is fair or worse. */
export function expectedRide(p: number, n: number, daily = CHALLENGE.dailyDecimal): number {
  return (daily * p) ** n;
}

/**
 * The daily win chance to quote: the picks' market-anchored chance, kept to 75-85% (a -500 honestly wins
 * about 80-84%), then pulled toward the real record once there is one.
 */
export function honestDailyProb(probs: number[], won: number, lost: number): number {
  const base = probs.length ? Math.min(0.85, Math.max(0.75, probs.reduce((s, p) => s + p, 0) / probs.length)) : 0.82;
  const prior = 15;
  return (won + prior * base) / (won + lost + prior);
}

/** Chance of n straight wins at a daily win chance p, as "1 in N". */
export function oneIn(p: number, n: number): number {
  return Math.max(1, Math.round(1 / p ** n));
}

/** A member's run: rides from their start until the first loss, which ends it (and stays on screen until they restart). */
export interface MemberRun {
  status: 'active' | 'lost';
  streak: number;
  /** What $1 has grown to (at the loss: what was riding when it lost). */
  multiplier: number;
  lostOn?: string;
  /** Days graded so far (wins, losses and pushes). */
  played: number;
}

export function memberRun(days: ChallengeDay[]): MemberRun {
  const run: MemberRun = { status: 'active', streak: 0, multiplier: 1, played: 0 };
  for (const d of [...days].sort((a, b) => a.date.localeCompare(b.date))) {
    if (d.status === 'pending') continue;
    run.played++;
    if (d.status === 'won') {
      run.streak++;
      run.multiplier *= Number(d.settledDecimal ?? d.decimal) || 1;
    } else if (d.status === 'lost') {
      run.status = 'lost';
      run.lostOn = d.date;
      return run;
    }
  }
  return run;
}
