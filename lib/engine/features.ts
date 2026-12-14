// Trend features: hit rates, streaks, head-to-head, projections and model probability.
import { COUNT_STATS, type GameLogEntry, type HitCount, type MatchupRatings, type Side, type Sport, type SubjectContext, type SubjectType } from './types';
import { clamp, mean, probOverNormal, probOverPoisson, recencyWeights, stdev, weightedMean } from './math';

export interface SportParams {
  halfLife: number; // games for recency weight to halve
  recentN: number; // "recent form" window
  sdWindow: number; // games used for volatility
  minSample: number; // below this the leg is skipped
  venueMin: number; // games needed per venue to use home/away splits
}

export const PARAMS: Record<Sport, SportParams> = {
  nba: { halfLife: 12, recentN: 10, sdWindow: 40, minSample: 8, venueMin: 8 },
  nfl: { halfLife: 5, recentN: 5, sdWindow: 20, minSample: 5, venueMin: 4 },
  nhl: { halfLife: 12, recentN: 10, sdWindow: 40, minSample: 8, venueMin: 8 },
  // Fights are priced by lib/engine/mma.ts; these only keep the table complete.
  mma: { halfLife: 4, recentN: 5, sdWindow: 10, minSample: 3, venueMin: 99 },
};

export function clears(value: number, line: number, side: Side): boolean {
  return side === 'Over' ? value > line : value < line;
}

export function countHits(values: number[], line: number, side: Side): HitCount {
  return { hits: values.filter((v) => clears(v, line, side)).length, games: values.length };
}

/** Consecutive most-recent games that cleared the line on this side. */
export function currentStreak(values: number[], line: number, side: Side): number {
  let n = 0;
  for (const v of values) {
    if (!clears(v, line, side)) break;
    n++;
  }
  return n;
}

export interface Projection {
  mean: number;
  sd: number;
  recentAvg: number;
  seasonAvg: number;
  allAvg: number;
  h2hAvg?: number;
  venueAvg?: number;
  oppAdj: number;
  restAdj: number;
  notes: string[];
  /** Players: projected opportunity and production per unit, when the stat has a volume driver. */
  volume?: VolumeProjection;
}

export interface VolumeProjection {
  mean: number;
  /** Projected minutes / time on ice / targets / carries / attempts. */
  units: number;
  /** Production per unit. */
  rate: number;
  unit: string;
}

/** How much of a player projection comes from opportunity x rate (vs his raw recent averages). */
export const VOLUME_WEIGHT: Record<Sport, number> = { nba: 0.5, nhl: 0.4, nfl: 0.6, mma: 0 };

/**
 * Per-unit rates are noisy, so they're shrunk: toward a league rate for NFL efficiency stats (yards per
 * target is mostly noise year to year), toward the player's own long-run rate elsewhere. `units` is how
 * much opportunity the prior is worth.
 */
const VOLUME_PRIOR: Record<string, { rate?: number; units: number }> = {
  'nfl:reception_yds': { rate: 7.6, units: 60 },
  'nfl:receptions': { rate: 0.66, units: 40 },
  'nfl:reception_longest': { rate: 2.2, units: 60 },
  'nfl:rush_yds': { rate: 4.3, units: 120 },
  'nfl:rush_reception_yds': { rate: 5.4, units: 80 },
  'nfl:pass_yds': { rate: 6.9, units: 250 },
  'nfl:pass_completions': { rate: 0.64, units: 200 },
  'nfl:pass_tds': { rate: 0.045, units: 400 },
  'nhl:goals': { units: 600 },
  'nhl:points': { units: 400 },
  'nhl:assists': { units: 400 },
  'nhl:pp_points': { units: 500 },
};
const UNIT_NAME: Record<Sport, (statKey: string) => string> = {
  nba: () => 'min',
  nhl: () => 'min TOI',
  nfl: (k) => (k.startsWith('pass_') ? 'attempts' : k === 'rush_yds' || k === 'rush_longest' ? 'carries' : k === 'rush_reception_yds' ? 'touches' : 'targets'),
  mma: () => '',
};

/**
 * Opportunity x production: projected opportunity from the last five games (most recent weighted most)
 * blended with the season, times a recency-weighted per-unit rate shrunk toward its prior.
 * Role changes (more minutes, a bigger target share) show up here within a game or two.
 */
export function volumeModel(history: GameLogEntry[], sport: Sport, statKey: string, currentSeason: number): VolumeProjection | undefined {
  const played = history.filter((h) => (h.volume ?? 0) > 0);
  if (played.length < 5) return undefined;
  const w5 = [0.3, 0.25, 0.2, 0.15, 0.1];
  const last = played.slice(0, 5);
  const recentUnits = last.reduce((s, h, i) => s + h.volume! * w5[i], 0) / w5.slice(0, last.length).reduce((a, b) => a + b, 0);
  const season = played.filter((h) => h.season === currentSeason);
  const seasonUnits = season.length >= 3 ? mean(season.map((h) => h.volume!)) : recentUnits;
  const units = 0.7 * recentUnits + 0.3 * seasonUnits;

  const window = played.slice(0, 40);
  const w = recencyWeights(window.length, PARAMS[sport].halfLife);
  const wv = window.reduce((s, h, i) => s + w[i] * h.value, 0);
  const wu = window.reduce((s, h, i) => s + w[i] * h.volume!, 0);
  const longRate = played.reduce((s, h) => s + h.value, 0) / played.reduce((s, h) => s + h.volume!, 0);
  const prior = VOLUME_PRIOR[`${sport}:${statKey}`] ?? { units: sport === 'nba' ? 150 : 250 };
  const anchor = prior.rate ?? longRate;
  const rate = (wv + prior.units * anchor) / (wu + prior.units);
  if (!Number.isFinite(rate) || !(units > 0)) return undefined;
  return { mean: units * rate, units, rate, unit: UNIT_NAME[sport](statKey) };
}

/** Home-court / home-field advantage in points, used for spreads and moneylines. */
const HOME_EDGE: Record<Sport, number> = { nba: 2.2, nfl: 1.6, nhl: 0.25, mma: 0 };

/**
 * Team totals from the matchup: the team's attack times the opponent's defense, both relative to the
 * league (the standard multiplicative model), with a home factor and back-to-back effects.
 * NHL: home teams outscore road teams by ~0.26-0.29 goals (x1.04 / x0.96); teams on zero rest go
 * -0.27 in goal differential (worse on the road), mostly through backup goalies.
 */
export const RATING = {
  /** Weight of the matchup projection vs the team's own scoring history. */
  weight: { nba: 0.5, nfl: 0.5, nhl: 0.6, mma: 0 } as Record<Sport, number>,
  /** Multiplier on the home team's expected points (road gets 2 - this). */
  home: { nba: 1.01, nfl: 1.035, nhl: 1.04, mma: 1 } as Record<Sport, number>,
  /** Second night of a back-to-back: own scoring, and what the rested opponent scores. */
  // NBA: second night is about -1.5 net rating, mostly worse defense (opponents score ~2.4 more per 100).
  b2bOwn: { nba: 0.995, nfl: 1, nhl: 0.97, mma: 1 } as Record<Sport, number>,
  b2bOpp: { nba: 1.01, nfl: 1, nhl: 1.05, mma: 1 } as Record<Sport, number>,
};

/** Expected points for one side of a matchup. */
export function ratingPoints(r: MatchupRatings, sport: Sport, side: 'home' | 'away'): number {
  const t = r[side];
  const o = r[side === 'home' ? 'away' : 'home'];
  if (!(r.league > 0)) return t.for;
  let exp = r.league * (t.for / r.league) * (o.against / r.league);
  exp *= side === 'home' ? RATING.home[sport] : 2 - RATING.home[sport];
  if (t.rest === 0) exp *= RATING.b2bOwn[sport];
  if (o.rest === 0) exp *= RATING.b2bOpp[sport];
  return exp;
}

function projectSeries(
  history: GameLogEntry[],
  ctx: SubjectContext,
  sport: Sport,
  subjectType: SubjectType,
  opponentId: string,
  isHome: boolean,
  statKey = '',
): Projection {
  const p = PARAMS[sport];
  const isMargin = statKey === 'margin';
  const vals = history.map((h) => h.value);
  const recent = vals.slice(0, p.recentN);
  const season = history.filter((h) => h.season === ctx.currentSeason).map((h) => h.value);
  const recentAvg = mean(recent);
  const seasonAvg = season.length >= 3 ? mean(season) : recentAvg;
  const allAvg = mean(vals);
  let base = 0.45 * recentAvg + 0.35 * seasonAvg + 0.2 * allAvg;
  const notes: string[] = [];

  // Spreads / moneyline: own strength minus opponent strength, plus venue.
  if (isMargin && ctx.oppNet !== undefined) {
    base = base - ctx.oppNet + (isHome ? HOME_EDGE[sport] : -HOME_EDGE[sport]);
  }

  const h2hVals = history.filter((h) => h.opponentId === opponentId).map((h) => h.value);
  let h2hAvg: number | undefined;
  if (h2hVals.length >= 2) {
    h2hAvg = mean(h2hVals);
    const w = h2hVals.length >= 4 ? 0.3 : 0.2;
    base = (1 - w) * base + w * h2hAvg;
  }

  let venueAvg: number | undefined;
  const venueVals = history.filter((h) => h.home === isHome).map((h) => h.value);
  if (!isMargin && venueVals.length >= p.venueMin && vals.length >= p.venueMin * 2) {
    venueAvg = mean(venueVals);
    base += 0.3 * (venueAvg - allAvg);
  }

  // Players: blend in opportunity x rate.
  let volume: VolumeProjection | undefined;
  if (subjectType === 'player' && VOLUME_WEIGHT[sport] > 0) {
    volume = volumeModel(history, sport, statKey, ctx.currentSeason);
    if (volume) base = (1 - VOLUME_WEIGHT[sport]) * base + VOLUME_WEIGHT[sport] * volume.mean;
  }

  let oppAdj = 0;
  if (!isMargin && subjectType !== 'game' && ctx.oppDefense && ctx.oppDefense.games >= 5 && ctx.oppDefense.leagueAvg > 0) {
    const { allowedAvg, leagueAvg } = ctx.oppDefense;
    if (subjectType === 'team') {
      oppAdj = 0.5 * (allowedAvg - leagueAvg);
    } else {
      oppAdj = base * 0.5 * (allowedAvg / leagueAvg - 1);
    }
    base += oppAdj;
  }

  let restAdj = 0;
  if (sport === 'nba' && ctx.restDays === 0 && !isMargin) {
    restAdj = -base * (subjectType === 'player' ? 0.02 : 0.005);
    base += restAdj;
    notes.push('Second night of a back-to-back');
  }
  if (sport === 'nhl' && ctx.restDays === 0 && !isMargin) notes.push('Second night of a back-to-back');

  // Team totals: blend in the matchup (attack vs the opponent's defense, home edge, rest).
  if (subjectType === 'team' && statKey === 'team_points' && ctx.ratings && RATING.weight[sport] > 0) {
    const w = RATING.weight[sport];
    base = (1 - w) * base + w * ratingPoints(ctx.ratings, sport, isHome ? 'home' : 'away');
  }

  const sdRaw = stdev(vals.slice(0, p.sdWindow));
  // Spread of outcomes never assumed tighter than these (hockey scores are small numbers).
  const floor = isMargin
    ? sport === 'nba' ? 10 : sport === 'nhl' ? 2.2 : 11
    : subjectType === 'player'
      ? Math.max(sport === 'nhl' ? 0.6 : 1, base * 0.15)
      : sport === 'nhl'
        ? Math.max(1, base * 0.3)
        : Math.max(4, base * 0.06);
  return { mean: base, sd: Math.max(sdRaw, floor), recentAvg, seasonAvg, allAvg, h2hAvg, venueAvg, oppAdj, restAdj, notes, volume };
}

/** Projection for a subject. Game totals average both teams' game-total histories. */
export function project(ctx: SubjectContext, sport: Sport, subjectType: SubjectType, statKey = ''): Projection {
  let proj: Projection;
  if (subjectType === 'game' && ctx.secondaryHistory?.length) {
    const a = projectSeries(ctx.history, ctx, sport, 'game', ctx.opponent.espnId, true);
    const b = projectSeries(ctx.secondaryHistory, ctx, sport, 'game', ctx.team.espnId, false);
    const combined = [...ctx.history, ...ctx.secondaryHistory].map((h) => h.value);
    // Both teams' game-total histories, blended with the matchup (each side's attack vs the other's defense).
    const hist = (a.mean + b.mean) / 2;
    const w = ctx.ratings ? RATING.weight[sport] : 0;
    const fromRatings = ctx.ratings ? ratingPoints(ctx.ratings, sport, 'home') + ratingPoints(ctx.ratings, sport, 'away') : hist;
    proj = {
      mean: (1 - w) * hist + w * fromRatings,
      sd: Math.max(stdev(combined), (a.mean + b.mean) * 0.03),
      recentAvg: (a.recentAvg + b.recentAvg) / 2,
      seasonAvg: (a.seasonAvg + b.seasonAvg) / 2,
      allAvg: (a.allAvg + b.allAvg) / 2,
      h2hAvg: a.h2hAvg,
      oppAdj: 0,
      restAdj: a.restAdj + b.restAdj,
      notes: [...new Set([...a.notes, ...b.notes])],
    };
  } else {
    proj = projectSeries(ctx.history, ctx, sport, subjectType, ctx.opponent.espnId, ctx.isHome, statKey);
  }
  if (ctx.projectionAdj) {
    proj.mean += ctx.projectionAdj;
  }
  if (ctx.projectionMult && ctx.projectionMult !== 1) {
    proj.mean *= ctx.projectionMult;
  }
  if (ctx.adjNotes?.length) proj.notes.push(...ctx.adjNotes);
  if (statKey !== 'margin') proj.mean = Math.max(0, proj.mean);
  return proj;
}

/**
 * How far the median sits below the average for right-skewed stats (research: NFL yardage medians run
 * ~3-4 yards under the average; NBA rebounds and assists ~0.2 under).
 */
export const SKEW_SHIFT: Record<string, (mean: number) => number> = {
  reception_yds: (m) => Math.min(4, 0.07 * m),
  rush_yds: (m) => Math.min(4, 0.07 * m),
  rush_reception_yds: (m) => Math.min(4, 0.06 * m),
  pass_yds: () => 4,
  rebounds: () => 0.2,
  assists: () => 0.2,
};

/** Small counts (blocks, steals, hockey stats...) are priced as Poisson; everything else as a normal curve. */
export function isCountStat(statKey: string, sport: Sport, mean: number): boolean {
  return (COUNT_STATS.has(statKey) || (sport === 'nhl' && statKey !== 'margin')) && mean < 10;
}

export interface ModelResult {
  modelProb: number;
  distProb: number;
  empiricalProb: number;
  sample: number;
}

/**
 * Model probability that the leg wins: a blend of the projected distribution
 * and a recency-weighted hit rate (shrunk toward the distribution), nudged by streaks.
 */
export function modelProbability(
  values: number[],
  line: number,
  side: Side,
  statKey: string,
  proj: Projection,
  sport: Sport,
  streak: number,
  oppositeStreak: number,
): ModelResult {
  // Goals, shots and other small counts follow a Poisson shape; hockey team and game goals too.
  const useCount = isCountStat(statKey, sport, proj.mean);
  // Right-skewed stats: the median sits below the average (books set lines near the median), so a
  // symmetric curve centred on the average leans too far to the over.
  const center = proj.mean - (useCount ? 0 : (SKEW_SHIFT[statKey]?.(proj.mean) ?? 0));
  const over = useCount ? probOverPoisson(line, proj.mean) : probOverNormal(line, center, proj.sd);
  const distProb = side === 'Over' ? over : 1 - over;

  const ws = recencyWeights(values.length, PARAMS[sport].halfLife);
  const hitsW = weightedMean(
    values.map((v) => (clears(v, line, side) ? 1 : 0)),
    ws,
  );
  const wN = ws.reduce((s, w) => s + w, 0);
  const k = 6; // prior strength in "games"
  const empiricalProb = (hitsW * wN + k * distProb) / (wN + k);

  let p = 0.55 * distProb + 0.45 * empiricalProb;
  // Streaks carry almost no information beyond the projection and the market (hot-hand and betting-market
  // studies put any real effect at 0-2 points; the hit rate above already counts those games): a capped 1-point nudge.
  if (streak >= 3) p += Math.min(0.01, 0.002 * (streak - 2));
  if (oppositeStreak >= 3) p -= Math.min(0.01, 0.002 * (oppositeStreak - 2));
  return { modelProb: clamp(p, 0.01, 0.985), distProb, empiricalProb, sample: values.length };
}
