// Builds the daily tickets: 2 per risk tier, each tier with its own leg-count range.
import { SIDELESS, type CandidateLeg, type SlateSport, type Sport, type Ticket, type TicketStyle, type Tier } from './types';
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
    blurb: 'Simple payouts. Only the most likely lines.',
    minLegs: 1,
    maxLegs: 2,
    targetDecimal: 1.6,
    minLegProb: 0.78,
    minEdge: -0.025,
    minPrice: -1500,
    maxPrice: -150,
    longshotMaxPrice: 0,
    maxPerGame: 1,
    maxPerPlayer: 1,
    longshotSlots: 0,
    score: (l) => winScore(l) + 0.01 * l.confidence,
  },
  safe: {
    label: 'Safe',
    legsLabel: '3–5 legs',
    blurb: 'Steady, likely legs stacked for a real payout.',
    minLegs: 3,
    maxLegs: 5,
    targetDecimal: 3.2,
    minLegProb: 0.66,
    minEdge: -0.025,
    minPrice: -1200,
    maxPrice: -110,
    longshotMaxPrice: 0,
    maxPerGame: 2,
    maxPerPlayer: 1,
    longshotSlots: 0,
    score: (l) => winScore(l) + 0.01 * l.confidence,
  },
  risky: {
    label: 'Risky',
    legsLabel: '6–9 legs',
    blurb: 'Ticket 1: best chance at a big payout. Ticket 2: hot streaks only.',
    minLegs: 6,
    maxLegs: 9,
    targetDecimal: 12,
    minLegProb: 0.55,
    minEdge: -0.03,
    minPrice: -900,
    maxPrice: 150,
    longshotMaxPrice: 0,
    maxPerGame: 2,
    maxPerPlayer: 2,
    longshotSlots: 0,
    score: (l) => winScore(l),
  },
  very_risky: {
    label: 'Very Risky',
    legsLabel: '10+ legs',
    blurb: 'Ticket 1: best chance at a huge payout. Ticket 2: hot streaks only.',
    minLegs: 10,
    maxLegs: 15,
    targetDecimal: 80,
    minLegProb: 0.55,
    minEdge: -0.03,
    minPrice: -900,
    maxPrice: 150,
    longshotMaxPrice: 0,
    maxPerGame: 3,
    maxPerPlayer: 2,
    longshotSlots: 0,
    score: (l) => winScore(l),
  },
};

/**
 * Picks are ranked by how likely they are to win. Price only breaks near-ties (most people bet on one app,
 * so a better price at some other book shouldn't decide a pick), and a line few apps carry gives way to one
 * that everybody's app has.
 */
export const PRICE_WEIGHT = 0.15;
export function availability(l: CandidateLeg): number {
  if (l.pricing !== 'book' || !l.books) return 0;
  return l.books >= 3 ? 0 : l.books === 2 ? -0.005 : -0.015;
}
export function winScore(l: CandidateLeg): number {
  return l.modelProb + PRICE_WEIGHT * l.edge + availability(l);
}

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

/**
 * What the day's tickets already use, so later tickets don't lean on the same lines.
 * A shared leg makes several tickets lose together (one 75% leg on 4 tickets: a 25% chance all 4 die at once).
 */
export interface Exposure {
  /** player / team / game total in one game -> tickets using it */
  subjects: Map<string, number>;
  /** a subject's stat family already on a ticket (points / threes / PRA count as one family) */
  families: Set<string>;
  /** exact lines already on a ticket */
  lines: Set<string>;
  /** side taken on a subject's stat, so a later ticket never bets the other way */
  sides: Map<string, 'Over' | 'Under'>;
}

export function newExposure(): Exposure {
  return { subjects: new Map(), families: new Set(), lines: new Set(), sides: new Map() };
}

/**
 * Stats that rise and fall together for one player. Rungs of the same stat are 0.55-0.92 correlated and
 * points vs threes 0.64, while points vs rebounds (0.24) or assists (0.13) barely move together, so a
 * reused player is far safer on a different family than on an adjusted line of the same stat.
 */
const STAT_FAMILY: Record<string, string> = {
  points: 'scoring',
  threes: 'scoring',
  pra: 'scoring',
  pa: 'scoring',
  pr: 'scoring',
  pass_yds: 'passing',
  pass_tds: 'passing',
  pass_completions: 'passing',
  pass_attempts: 'passing',
  reception_yds: 'receiving',
  receptions: 'receiving',
  longest_reception: 'receiving',
  rush_yds: 'rushing',
  rush_attempts: 'rushing',
  rush_reception_yds: 'scrimmage',
  goals: 'nhl_scoring',
  pp_points: 'nhl_scoring',
};
const familyKey = (l: Pick<CandidateLeg, 'oddsEventId' | 'subjectName' | 'statKey' | 'sport'>) =>
  `${exposureKey(l)}|${l.sport === 'nhl' && l.statKey === 'points' ? 'nhl_scoring' : (STAT_FAMILY[l.statKey] ?? l.statKey)}`;

/** One player, team or game total in one game: the same subject on any line counts as the same exposure. */
export function exposureKey(l: Pick<CandidateLeg, 'oddsEventId' | 'subjectName'>): string {
  return `${l.oddsEventId}|${l.subjectName.toLowerCase()}`;
}
/** One exact line: subject, stat, side and number. */
export function lineKey(l: Pick<CandidateLeg, 'oddsEventId' | 'subjectName' | 'statKey' | 'side' | 'line'>): string {
  return `${exposureKey(l)}|${l.statKey}|${l.side}|${l.line}`;
}
const statKeyOf = (l: Pick<CandidateLeg, 'oddsEventId' | 'subjectName' | 'statKey'>) => `${exposureKey(l)}|${l.statKey}`;

export function addExposure(e: Exposure, legs: Pick<CandidateLeg, 'oddsEventId' | 'subjectName' | 'statKey' | 'side' | 'line' | 'sport'>[]) {
  for (const k of new Set(legs.map(exposureKey))) e.subjects.set(k, (e.subjects.get(k) ?? 0) + 1);
  for (const l of legs) {
    e.families.add(familyKey(l));
    e.lines.add(lineKey(l));
    if (!e.sides.has(statKeyOf(l))) e.sides.set(statKeyOf(l), l.side);
  }
}

/**
 * How much a leg leans on what earlier tickets used: 0 a fresh player; 1 a used player on a different stat
 * family; 2 an adjusted line of a stat already used; 3 the exact same line. Tickets fill in that order.
 */
export function reuseRank(l: CandidateLeg, e: Exposure): number {
  if (!e.subjects.get(exposureKey(l))) return 0;
  if (!e.families.has(familyKey(l))) return 1;
  return e.lines.has(lineKey(l)) ? 3 : 2;
}

/** A subject may appear on at most this many of the day's tickets, and only when the slate is too thin otherwise. */
const MAX_REPEATS = 2;

/**
 * How freely a leg may reuse what earlier tickets used:
 * 0 = fresh subjects only; 1 = a used subject on a different line (same side); 2 = last resort, the same line again.
 */
function allowed(l: CandidateLeg, e: Exposure, level: 0 | 1 | 2): boolean {
  const uses = e.subjects.get(exposureKey(l)) ?? 0;
  if (uses === 0) return true;
  if (level === 0 || uses >= MAX_REPEATS) return false;
  const side = e.sides.get(statKeyOf(l));
  if (side && side !== l.side) return false;
  return level === 2 || !e.lines.has(lineKey(l));
}

/** Sports' official tickets use only these lines; every other prop stays available in Build. */
export const OFFICIAL_STATS: Partial<Record<Sport, Set<string>>> = {
  // Hockey picks lean on game data and matchups: goal totals, points and shots.
  nhl: new Set(['team_points', 'game_points', 'points', 'shots_on_goal']),
};
export function officialPool(candidates: CandidateLeg[]): CandidateLeg[] {
  return candidates.filter((l) => !OFFICIAL_STATS[l.sport] || OFFICIAL_STATS[l.sport]!.has(l.statKey));
}

/** NBA tickets lean on team and game totals: a small ranking boost and a few reserved slots per ticket. */
const isNbaTotal = (l: CandidateLeg) => l.sport === 'nba' && (l.statKey === 'team_points' || l.statKey === 'game_points');
const NBA_TOTAL_BONUS = 0.03;
const NBA_TOTAL_SLOTS: Record<Tier, number> = { super_safe: 1, safe: 1, risky: 2, very_risky: 3 };

/** Legs with this long a run of hits on the line (and 8+ of the last 10) feed the "Hot streaks" tickets. */
export const STREAK_MIN = 6;
const STREAK_PAYOUT_SHARE = 0.5;
const onStreak = (l: CandidateLeg) => l.streak >= STREAK_MIN && l.hitL10.games >= 8 && l.hitL10.hits / l.hitL10.games >= 0.8;

/**
 * Chance-efficient order for long tickets: how much hit probability a leg costs per unit of payout it adds
 * (-ln p / ln decimal). Legs near the top lose the least chance for the payout they bring.
 */
function chanceCost(l: CandidateLeg): number {
  const gain = Math.log(americanToDecimal(l.price));
  const p = Math.min(0.995, l.modelProb + (isNbaTotal(l) ? NBA_TOTAL_BONUS : 0));
  return gain > 0 ? -Math.log(Math.max(0.01, p)) / gain : 99;
}

/**
 * Fills a ticket from `ranked` (best first) until it pays about `target`.
 * The payout still needed is spread over the legs still to add: a leg priced far too short to get there
 * in the slots left, or so long it would blow past the target before the ticket has its minimum legs,
 * is skipped. Once the payout is reached, any legs still needed are the most likely ones left.
 */
function fillToTarget(ranked: CandidateLeg[], cfg: TierConfig, target: number, seed: CandidateLeg[] = []): CandidateLeg[] {
  const legs = [...seed];
  const need = Math.log(target);
  const gainOf = (l: CandidateLeg) => Math.log(americanToDecimal(l.price));
  const safest = [...ranked].sort((a, b) => b.modelProb - a.modelProb);
  while (legs.length < cfg.maxLegs) {
    const have = legs.reduce((s, l) => s + gainOf(l), 0);
    if (legs.length >= cfg.minLegs && have >= need) break;
    let next: CandidateLeg | undefined;
    if (have >= need) {
      next = safest.find((l) => !legs.some((x) => x.id === l.id) && compatible(legs, l, cfg));
    } else {
      const perLeg = (need - have) / Math.max(1, cfg.minLegs - legs.length);
      const tooShort = ((need - have) / (cfg.maxLegs - legs.length)) * 0.45;
      const tooLong = Math.max(0.4, perLeg * 2.2);
      next =
        ranked.find((l) => !legs.some((x) => x.id === l.id) && gainOf(l) >= tooShort && gainOf(l) <= tooLong && compatible(legs, l, cfg)) ??
        ranked.find((l) => !legs.some((x) => x.id === l.id) && gainOf(l) >= tooShort && compatible(legs, l, cfg));
    }
    if (!next) break;
    legs.push(next);
  }
  return legs;
}

function reserveNbaTotals(ranked: CandidateLeg[], cfg: TierConfig, slots: number): CandidateLeg[] {
  const seed: CandidateLeg[] = [];
  for (const l of ranked) {
    if (seed.length >= slots) break;
    if (isNbaTotal(l) && compatible(seed, l, cfg)) seed.push(l);
  }
  return seed;
}

/**
 * Builds the tier's tickets.
 * Super Safe and Safe: the most likely legs (market-anchored) with a fair price.
 * Risky and Very Risky: ticket 1 "Best chances" (the legs that give the highest chance of hitting the
 * tier's payout, any market) and ticket 2 "Hot streaks" (only legs riding long hit streaks).
 * `exposure` carries what earlier tickets used: fresh players first, then a used player on a different
 * line, and the same line again only when a thin slate leaves nothing else.
 */
export function buildTierTickets(
  sport: SlateSport,
  tier: Tier,
  candidates: CandidateLeg[],
  count = PICKS_PER_TIER,
  exposure: Exposure = newExposure(),
): Ticket[] {
  const cfg = tierConfigForSlate(tier, candidates);
  const long = tier === 'risky' || tier === 'very_risky';
  const tickets: Ticket[] = [];
  const nbaSlots = NBA_TOTAL_SLOTS[tier];

  for (let n = 1; n <= count; n++) {
    const style: TicketStyle | undefined = long ? (n === 2 ? 'streak' : 'best') : undefined;
    let built: CandidateLeg[] = [];
    let builtStyle = style;
    attempts: for (const level of [0, 1, 2] as const) {
      for (const relax of [0, 0.04, 0.08]) {
        const pool = candidates.filter((l) => eligible(l, cfg, relax) && allowed(l, exposure, level));
        const reuse = (l: CandidateLeg) => reuseRank(l, exposure);
        if (!long) {
          const rank = (l: CandidateLeg) => cfg.score(l) + (isNbaTotal(l) ? NBA_TOTAL_BONUS : 0);
          const ranked = pool.sort((a, b) => reuse(a) - reuse(b) || rank(b) - rank(a));
          built = fill(ranked, reserveNbaTotals(ranked, cfg, nbaSlots), cfg, new Set());
        } else {
          for (const s of style === 'streak' ? (['streak', 'best'] as const) : (['best'] as const)) {
            const source = s === 'streak' ? pool.filter(onStreak) : pool;
            const ranked =
              s === 'streak'
                ? source.sort((a, b) => reuse(a) - reuse(b) || b.streak - a.streak || b.modelProb - a.modelProb)
                : source.sort((a, b) => reuse(a) - reuse(b) || chanceCost(a) - chanceCost(b));
            const seed = s === 'best' ? reserveNbaTotals(ranked, cfg, nbaSlots) : [];
            // The best-chances ticket carries the tier's full payout; streak legs are mostly favorites, so that ticket aims lower.
            built = fillToTarget(ranked, cfg, s === 'streak' ? cfg.targetDecimal * STREAK_PAYOUT_SHARE : cfg.targetDecimal, seed);
            builtStyle = s;
            if (built.length >= cfg.minLegs) break;
          }
        }
        if (built.length >= cfg.minLegs) break attempts;
      }
    }
    if (built.length < cfg.minLegs) break;
    const t = makeTicket(sport, tier, n, built);
    if (builtStyle) t.style = builtStyle;
    tickets.push(t);
    addExposure(exposure, built);
  }
  return tickets;
}

/**
 * The day's official tickets for one slate. Safest tiers pick first so they get the strongest legs.
 * `exposure` can carry lines already used elsewhere today (Mix passes the sport tickets' legs).
 */
export function buildAllTickets(sport: SlateSport, candidates: CandidateLeg[], exposure: Exposure = newExposure()): Ticket[] {
  const pool = officialPool(candidates);
  return TIER_ORDER.flatMap((t) => buildTierTickets(sport, t, pool, PICKS_PER_TIER, exposure));
}

export type SortMode = 'probability' | 'edge' | 'payout' | 'streak';

/** Build and the streak board take legs priced about fairly or better (model within the book's hold). */
export const MIN_BUILD_EDGE = -0.02;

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
  probability: (l) => winScore(l),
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
  // Probabilities are market-anchored, so a fairly priced leg sits a touch below zero edge (the book's hold).
  const pool = filterPool(candidates, { minLegProb: 0.5, ...req })
    .filter((l) => l.edge > MIN_BUILD_EDGE)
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
    // Long runs (10+, 20+) mostly live on short-priced rungs, so the board goes down to -1000.
    const alive = ladder.filter((l) => l.streak >= minStreak && l.edge > MIN_BUILD_EDGE && l.price >= -1000);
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
