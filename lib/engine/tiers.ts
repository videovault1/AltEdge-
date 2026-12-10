// Builds the daily tickets: 2 per risk tier, each tier with its own leg-count range.
import { SIDELESS, type CandidateLeg, type SlateSport, type Ticket, type Tier } from './types';
import { americanToDecimal, decimalToAmerican } from './math';

export interface TierConfig {
  label: string;
  legsLabel: string;
  blurb: string;
  minLegs: number;
  maxLegs: number;
  targetDecimal: number; // stop adding legs once the ticket pays at least this
  minLegProb: number;
  minEdge: number;
  minPrice: number; // ignore near-certain legs priced below this (they add nothing)
  maxPrice: number; // regular legs priced above this belong to riskier tiers
  longshotMaxPrice: number;
  maxPerGame: number;
  maxPerPlayer: number;
  longshotSlots: number; // high-payout "hidden hit-rate" legs allowed
  score: (l: CandidateLeg) => number;
}

export const TIER_ORDER: Tier[] = ['super_safe', 'safe', 'risky', 'very_risky'];
export const PICKS_PER_TIER = 2;

export const TIERS: Record<Tier, TierConfig> = {
  super_safe: {
    label: 'Super Safe',
    legsLabel: '1–2 legs',
    blurb: 'Simple payouts. Only the strongest alt lines.',
    minLegs: 1,
    maxLegs: 2,
    targetDecimal: 1.6,
    minLegProb: 0.8,
    minEdge: 0.005,
    minPrice: -1500,
    maxPrice: -150,
    longshotMaxPrice: 0,
    maxPerGame: 1,
    maxPerPlayer: 1,
    longshotSlots: 0,
    score: (l) => l.modelProb + l.edge + 0.02 * l.confidence,
  },
  safe: {
    label: 'Safe',
    legsLabel: '3–5 legs',
    blurb: 'Steady trend legs stacked for a real payout.',
    minLegs: 3,
    maxLegs: 5,
    targetDecimal: 3.2,
    minLegProb: 0.7,
    minEdge: 0.005,
    minPrice: -1200,
    maxPrice: -120,
    longshotMaxPrice: 0,
    maxPerGame: 2,
    maxPerPlayer: 1,
    longshotSlots: 0,
    score: (l) => 0.7 * l.modelProb + 1.5 * l.edge + 0.03 * l.confidence,
  },
  risky: {
    label: 'Risky',
    legsLabel: '6–9 legs',
    blurb: 'Value legs plus a couple of stretched alt lines.',
    minLegs: 6,
    maxLegs: 9,
    targetDecimal: 12,
    minLegProb: 0.6,
    minEdge: 0.015,
    minPrice: -800,
    maxPrice: 120,
    longshotMaxPrice: 300,
    maxPerGame: 2,
    maxPerPlayer: 2,
    longshotSlots: 1,
    score: (l) => 2 * l.edge + 0.4 * l.modelProb + 0.1 * Math.min(americanToDecimal(l.price) - 1, 1.2),
  },
  very_risky: {
    label: 'Very Risky',
    legsLabel: '10+ legs',
    blurb: 'Unlikely but possible. Big alt-line payouts.',
    minLegs: 10,
    maxLegs: 15,
    targetDecimal: 80,
    minLegProb: 0.55,
    minEdge: 0.015,
    minPrice: -700,
    maxPrice: 120,
    longshotMaxPrice: 400,
    maxPerGame: 3,
    maxPerPlayer: 2,
    longshotSlots: 2,
    score: (l) => 2 * l.edge + 0.3 * l.modelProb + 0.1 * Math.min(americanToDecimal(l.price) - 1, 1.2),
  },
};

function isTotal(l: CandidateLeg) {
  return l.subjectType === 'team' || l.subjectType === 'game';
}

/** Can `leg` join a ticket that already holds `legs`? */
export function compatible(legs: CandidateLeg[], leg: CandidateLeg, cfg: Pick<TierConfig, 'maxPerGame' | 'maxPerPlayer'>): boolean {
  if (legs.some((l) => l.id === leg.id)) return false;
  // One line per subject+stat (no laddering the same stat inside a ticket).
  if (legs.some((l) => l.oddsEventId === leg.oddsEventId && l.subjectName === leg.subjectName && l.statKey === leg.statKey)) {
    return false;
  }
  const sameGame = legs.filter((l) => l.oddsEventId === leg.oddsEventId);
  if (sameGame.length >= cfg.maxPerGame) return false;
  // Fights: one leg per bout (a win, a method and a round count can contradict each other).
  if (leg.sport === 'mma' && sameGame.length) return false;
  // Scoring legs in the same game must point the same way (no team over + game under).
  const isPts = (l: CandidateLeg) => isTotal(l) && l.statKey !== 'margin';
  if (isPts(leg) && sameGame.some((l) => isPts(l) && l.side !== leg.side)) return false;
  // One side / spread / moneyline per game.
  if (leg.statKey === 'margin' && sameGame.some((l) => l.statKey === 'margin')) return false;
  if (leg.subjectType === 'player') {
    const samePlayer = legs.filter((l) => l.subjectType === 'player' && l.subjectName === leg.subjectName);
    if (samePlayer.length >= cfg.maxPerPlayer) return false;
  }
  return true;
}

export function makeTicket(sport: SlateSport, tier: Tier, ticketNo: number, legs: CandidateLeg[]): Ticket {
  const decimalOdds = legs.reduce((d, l) => d * americanToDecimal(l.price), 1);
  const modelProb = legs.reduce((p, l) => p * l.modelProb, 1);
  const impliedProb = 1 / decimalOdds;
  return {
    sport,
    tier,
    ticketNo,
    legs,
    decimalOdds,
    americanOdds: decimalToAmerican(decimalOdds),
    modelProb,
    impliedProb,
    edge: modelProb - impliedProb,
    ev: modelProb * decimalOdds - 1,
  };
}

function eligible(l: CandidateLeg, cfg: TierConfig, relax: number): boolean {
  return (
    l.modelProb >= cfg.minLegProb - relax &&
    l.edge >= cfg.minEdge - relax / 2 &&
    l.price >= cfg.minPrice &&
    l.price <= cfg.maxPrice &&
    credible(l) &&
    new Date(l.commenceTime).getTime() > Date.now()
  );
}

/**
 * An edge this large against a sharp market usually means the model is missing news
 * (injury, rest, stale line). Such legs stay visible in the pool but never go on a ticket.
 */
export const MAX_CREDIBLE_EDGE = 0.2;
export function credible(l: CandidateLeg): boolean {
  return l.edge <= MAX_CREDIBLE_EDGE;
}

function isLongshot(l: CandidateLeg, cfg: TierConfig): boolean {
  return (
    l.price >= 100 &&
    l.price <= cfg.longshotMaxPrice &&
    l.modelProb >= 0.3 &&
    credible(l) &&
    // Book-priced: a real gap vs the price. Model-priced: the stretched line keeps hitting.
    (l.pricing === 'model' ? l.hiddenHitRate : l.ev >= 0.08 && l.edge >= 0.04)
  );
}

function fill(
  pool: CandidateLeg[],
  start: CandidateLeg[],
  cfg: TierConfig,
  banned: Set<string>,
): CandidateLeg[] {
  const legs = [...start];
  for (const leg of pool) {
    if (legs.length >= cfg.maxLegs) break;
    const dec = legs.reduce((d, l) => d * americanToDecimal(l.price), 1);
    if (legs.length >= cfg.minLegs && dec >= cfg.targetDecimal) break;
    if (banned.has(leg.id)) continue;
    if (compatible(legs, leg, cfg)) legs.push(leg);
  }
  return legs;
}

/** Games on the slate that haven't started yet. */
export function upcomingGames(candidates: CandidateLeg[]): number {
  const now = Date.now();
  return new Set(candidates.filter((l) => new Date(l.commenceTime).getTime() > now).map((l) => l.oddsEventId)).size;
}

/**
 * On a thin slate (NFL Monday/Thursday, a 2-game NBA night) a tier can't reach its leg count
 * across games, so it allows enough legs per game to build same-game parlays instead.
 * The other same-game rules still apply: one line per player stat, scoring legs agree, one side per game.
 */
export function tierConfigForSlate(tier: Tier, candidates: CandidateLeg[]): TierConfig {
  const cfg = TIERS[tier];
  const games = Math.max(1, upcomingGames(candidates));
  const needed = Math.ceil(cfg.minLegs / games);
  if (needed <= cfg.maxPerGame) return cfg;
  return { ...cfg, maxPerGame: Math.min(cfg.maxLegs, needed + 1) };
}

/** True when every leg is from one game (a same-game parlay). */
export function isSameGame(legs: Array<{ matchup: string; commenceTime: string }>): boolean {
  return legs.length > 1 && legs.every((l) => l.matchup === legs[0].matchup && l.commenceTime === legs[0].commenceTime);
}

/** Builds up to PICKS_PER_TIER tickets for one tier from the day's candidate pool. */
/** A leg this likely may repeat across the day's tickets (at most MAX_REPEATS times); others appear once. */
export const REPEAT_OK_PROB = 0.9;
const MAX_REPEATS = 2;

/** One player, team or game total in one game: the same subject on any line counts as the same exposure. */
export function exposureKey(l: CandidateLeg): string {
  return `${l.oddsEventId}|${l.subjectName.toLowerCase()}`;
}

/**
 * Builds up to PICKS_PER_TIER tickets for one tier.
 * `exposure` counts how many of the day's tickets already use each player/team/game: those are skipped
 * unless the leg is near-certain, so the slate isn't the same few players on slightly different lines.
 * Only when a thin slate can't fill a tier that way are repeats allowed (fresh subjects still go first).
 */
export function buildTierTickets(
  sport: SlateSport,
  tier: Tier,
  candidates: CandidateLeg[],
  count = PICKS_PER_TIER,
  exposure: Map<string, number> = new Map(),
): Ticket[] {
  const cfg = tierConfigForSlate(tier, candidates);
  const tickets: Ticket[] = [];
  const usedHeavily = new Set<string>();
  const uses = (l: CandidateLeg) => exposure.get(exposureKey(l)) ?? 0;
  const fresh = (l: CandidateLeg) => uses(l) === 0 || (l.modelProb >= REPEAT_OK_PROB && uses(l) < MAX_REPEATS);

  for (let n = 1; n <= count; n++) {
    let built: CandidateLeg[] = [];
    // Strict: no repeated subjects. Then relax leg thresholds slightly, and only then allow repeats.
    attempts: for (const strict of [true, false]) {
      for (const relax of [0, 0.04, 0.08]) {
        const ranked = candidates.filter((l) => eligible(l, cfg, relax) && (!strict || fresh(l)));
        const pool = ranked.sort((a, b) => Number(!fresh(a)) - Number(!fresh(b)) || uses(a) - uses(b) || cfg.score(b) - cfg.score(a));
        const longshots = candidates
          .filter((l) => cfg.longshotSlots > 0 && isLongshot(l, cfg) && new Date(l.commenceTime).getTime() > Date.now() && (!strict || fresh(l)))
          .sort((a, b) => Number(!fresh(a)) - Number(!fresh(b)) || Number(b.hiddenHitRate) - Number(a.hiddenHitRate) || b.ev - a.ev);

        const seed: CandidateLeg[] = [];
        for (const l of longshots) {
          if (seed.length >= cfg.longshotSlots) break;
          if (!usedHeavily.has(l.id) && compatible(seed, l, cfg)) seed.push(l);
        }
        built = fill(pool, seed, cfg, usedHeavily);
        if (built.length >= cfg.minLegs) break attempts;
      }
    }
    if (built.length < cfg.minLegs) break;
    tickets.push(makeTicket(sport, tier, n, built));
    // The next ticket may not reuse the stronger half of this one, and every subject now counts as used.
    built.slice(0, Math.ceil(built.length / 2)).forEach((l) => usedHeavily.add(l.id));
    for (const k of new Set(built.map(exposureKey))) exposure.set(k, (exposure.get(k) ?? 0) + 1);
  }
  return tickets;
}

export function buildAllTickets(sport: SlateSport, candidates: CandidateLeg[]): Ticket[] {
  // Safest tiers pick first so they get the strongest legs; longer tickets then spread across other players.
  const exposure = new Map<string, number>();
  return TIER_ORDER.flatMap((t) => buildTierTickets(sport, t, candidates, PICKS_PER_TIER, exposure));
}

export type SortMode = 'probability' | 'edge' | 'payout' | 'streak';

export interface CustomRequest {
  legs: number;
  statKeys?: string[]; // e.g. ["rebounds","assists"], ["team_points"], ["margin"]
  subjectTypes?: Array<'team' | 'game' | 'player'>;
  lineTypes?: Array<'main' | 'alt'>;
  side?: 'Over' | 'Under';
  minLegProb?: number;
  maxLegProb?: number;
  minPrice?: number; // per-leg American odds floor, e.g. -400
  maxPrice?: number; // per-leg ceiling, e.g. +300
  minStreak?: number; // only legs riding a streak of at least this many games
  minH2H?: number; // only legs that cleared in at least this share of head-to-head games (0..1)
  teams?: string[]; // abbreviations or names
  players?: string[];
  search?: string[]; // free text: matches player, team or matchup
  legIds?: string[]; // user hand-picked legs (slip): use exactly these
  maxPerGame?: number;
  sort?: SortMode;
}

const lc = (s: string) => s.toLowerCase();

/** Applies a request's filters to the candidate pool (no ticket building). */
export function filterPool(candidates: CandidateLeg[], req: Partial<CustomRequest>): CandidateLeg[] {
  const teamMatch = (l: CandidateLeg) =>
    !req.teams?.length ||
    req.teams.some((t) =>
      [l.homeTeam.abbr, l.homeTeam.name, l.awayTeam.abbr, l.awayTeam.name].some((x) => lc(x).includes(lc(t))),
    );
  const playerMatch = (l: CandidateLeg) =>
    !req.players?.length || req.players.some((p) => lc(l.subjectName).includes(lc(p)));
  const searchMatch = (l: CandidateLeg) =>
    !req.search?.length ||
    req.search.some((q) =>
      [l.subjectName, l.homeTeam.name, l.homeTeam.abbr, l.awayTeam.name, l.awayTeam.abbr].some((x) => lc(x).includes(lc(q))),
    );
  return candidates.filter(
    (l) =>
      new Date(l.commenceTime).getTime() > Date.now() &&
      credible(l) &&
      (!req.statKeys?.length || req.statKeys.includes(l.statKey)) &&
      (!req.subjectTypes?.length || req.subjectTypes.includes(l.subjectType)) &&
      (!req.lineTypes?.length || req.lineTypes.includes(l.lineType)) &&
      (!req.side || l.side === req.side || SIDELESS.has(l.statKey)) &&
      l.modelProb >= (req.minLegProb ?? 0) &&
      l.modelProb <= (req.maxLegProb ?? 1) &&
      l.price >= (req.minPrice ?? -100000) &&
      l.price <= (req.maxPrice ?? 100000) &&
      l.streak >= (req.minStreak ?? 0) &&
      (!req.minH2H || (l.h2h.games >= 2 && l.h2h.hits / l.h2h.games >= req.minH2H)) &&
      teamMatch(l) &&
      playerMatch(l) &&
      searchMatch(l),
  );
}

const SORTERS: Record<SortMode, (l: CandidateLeg) => number> = {
  probability: (l) => l.modelProb + 0.5 * l.edge,
  edge: (l) => l.edge + 0.1 * l.modelProb,
  payout: (l) => l.ev + 0.15 * Math.min(americanToDecimal(l.price) - 1, 3),
  streak: (l) => l.streak + 5 * l.edge + l.modelProb,
};

/** Personalized ticket: filter the pool by what the user wants, then pick the best compatible +EV legs. */
export function buildCustomTicket(sport: SlateSport, candidates: CandidateLeg[], req: CustomRequest): Ticket | null {
  if (req.legIds?.length) {
    // The user's own slip: keep their legs (even negative-edge ones), drop only started games and conflicts.
    const chosen: CandidateLeg[] = [];
    for (const id of req.legIds) {
      const l = candidates.find((c) => c.id === id);
      if (!l || new Date(l.commenceTime).getTime() <= Date.now()) continue;
      if (compatible(chosen, l, { maxPerGame: 6, maxPerPlayer: 3 })) chosen.push(l);
    }
    return chosen.length ? makeTicket(sport, tierForLegs(chosen.length), 0, chosen) : null;
  }
  const sort = SORTERS[req.sort ?? 'probability'];
  const pool = filterPool(candidates, { minLegProb: 0.5, ...req })
    .filter((l) => l.edge > 0)
    .sort((a, b) => sort(b) - sort(a));
  const cfg = { maxPerGame: req.maxPerGame ?? 3, maxPerPlayer: 2 };
  const legs: CandidateLeg[] = [];
  for (const l of pool) {
    if (legs.length >= req.legs) break;
    if (compatible(legs, l, cfg)) legs.push(l);
  }
  if (!legs.length) return null;
  return makeTicket(sport, tierForLegs(legs.length), 0, legs);
}

export function tierForLegs(n: number): Tier {
  return n <= 2 ? 'super_safe' : n <= 5 ? 'safe' : n <= 9 ? 'risky' : 'very_risky';
}

export interface StreakItem {
  key: string;
  subject: string;
  statKey: string;
  side: string;
  matchup: string;
  /** The highest-paying line whose streak is still alive and still +EV. */
  best: CandidateLeg;
  /** The safest line on the same ladder (highest model probability, then longest streak). */
  safest: CandidateLeg;
  /** Longest live streak on the ladder. */
  streak: number;
  /** The standard line, if offered. */
  main?: CandidateLeg;
}

/**
 * Streak board: for every subject/stat/side ladder, find the alt line that pays the most
 * while the streak still holds, alongside the main line and the safest rung.
 */
export type StreakSort = 'smart' | 'streak' | 'payout' | 'safest' | 'value';

export function streakBoard(candidates: CandidateLeg[], req: Partial<CustomRequest> = {}, limit = 40, sort: StreakSort = 'smart'): StreakItem[] {
  const minStreak = req.minStreak ?? 3;
  const pool = filterPool(candidates, { ...req, minStreak: 0 });
  const ladders = new Map<string, CandidateLeg[]>();
  for (const l of pool) {
    const k = `${l.oddsEventId}|${l.subjectName}|${l.statKey}|${l.side}`;
    if (!ladders.has(k)) ladders.set(k, []);
    ladders.get(k)!.push(l);
  }
  const items: StreakItem[] = [];
  for (const [key, ladder] of ladders) {
    const alive = ladder.filter((l) => l.streak >= minStreak && l.edge > 0 && l.price >= -600);
    if (!alive.length) continue;
    const best = [...alive].sort((a, b) => americanToDecimal(b.price) - americanToDecimal(a.price))[0];
    const safest = [...alive].sort((a, b) => b.modelProb - a.modelProb || b.streak - a.streak)[0];
    const main =
      ladder.find((l) => l.lineType === 'main' && (l.statKey !== 'margin' || l.line !== 0)) ??
      ladder.find((l) => l.mainLine !== undefined && l.line === l.mainLine);
    const streak = Math.max(...alive.map((l) => l.streak));
    items.push({ key, subject: best.subjectName, statKey: best.statKey, side: best.side, matchup: best.matchup, best, safest, main, streak });
  }
  const smart = (i: StreakItem) =>
    0.05 * Math.min(i.best.streak, 10) + 3 * i.best.edge + 0.3 * Math.min(americanToDecimal(i.best.price) - 1, 2);
  const order: Record<StreakSort, (a: StreakItem, b: StreakItem) => number> = {
    smart: (a, b) => smart(b) - smart(a),
    streak: (a, b) => b.streak - a.streak || b.best.edge - a.best.edge,
    payout: (a, b) => americanToDecimal(b.best.price) - americanToDecimal(a.best.price) || b.streak - a.streak,
    safest: (a, b) => b.safest.modelProb - a.safest.modelProb || b.streak - a.streak,
    value: (a, b) => b.best.edge - a.best.edge || b.streak - a.streak,
  };
  return items.sort(order[sort] ?? order.smart).slice(0, limit);
}

/** Every rung of one subject's ladder (main + alts), for the line explorer. */
export function ladderFor(candidates: CandidateLeg[], subject: string, statKey: string): CandidateLeg[] {
  const q = lc(subject.trim());
  const sorted = (legs: CandidateLeg[]) => legs.sort((a, b) => (a.side === b.side ? a.line - b.line : a.side.localeCompare(b.side)));
  const forStat = candidates.filter((l) => l.statKey === statKey);
  const exact = forStat.filter((l) => lc(l.subjectName) === q);
  if (exact.length || !q) return sorted(exact);
  // Partial names ("Oliveira", "Brunson"), or a fighter / team name for a fight or game line.
  const near = forStat.filter(
    (l) =>
      lc(l.subjectName).includes(q) ||
      ((l.subjectType === 'game' || l.subjectType === 'team') && [l.homeTeam.name, l.awayTeam.name, l.matchup].some((x) => lc(x).includes(q))),
  );
  if (!near.length) return [];
  // One ladder only: the first subject in the first matching game.
  const first = near[0];
  return sorted(near.filter((l) => l.oddsEventId === first.oddsEventId && l.subjectName === first.subjectName));
}
