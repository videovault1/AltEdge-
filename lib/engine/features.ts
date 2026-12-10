// Trend features: hit rates, streaks, head-to-head, projections and model probability.
import { COUNT_STATS, type GameLogEntry, type HitCount, type Side, type Sport, type SubjectContext, type SubjectType } from './types';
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
}

/** Home-court / home-field advantage in points, used for spreads and moneylines. */
const HOME_EDGE: Record<Sport, number> = { nba: 2.2, nfl: 1.6, nhl: 0.25, mma: 0 };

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
    restAdj = -base * (subjectType === 'player' ? 0.03 : 0.015);
    base += restAdj;
    notes.push('Second night of a back-to-back');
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
  return { mean: base, sd: Math.max(sdRaw, floor), recentAvg, seasonAvg, allAvg, h2hAvg, venueAvg, oppAdj, restAdj, notes };
}

/** Projection for a subject. Game totals average both teams' game-total histories. */
export function project(ctx: SubjectContext, sport: Sport, subjectType: SubjectType, statKey = ''): Projection {
  let proj: Projection;
  if (subjectType === 'game' && ctx.secondaryHistory?.length) {
    const a = projectSeries(ctx.history, ctx, sport, 'game', ctx.opponent.espnId, true);
    const b = projectSeries(ctx.secondaryHistory, ctx, sport, 'game', ctx.team.espnId, false);
    const combined = [...ctx.history, ...ctx.secondaryHistory].map((h) => h.value);
    proj = {
      mean: (a.mean + b.mean) / 2,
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
  if (ctx.adjNotes?.length) proj.notes.push(...ctx.adjNotes);
  if (statKey !== 'margin') proj.mean = Math.max(0, proj.mean);
  return proj;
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
  const useCount = (COUNT_STATS.has(statKey) || (sport === 'nhl' && statKey !== 'margin')) && proj.mean < 10;
  const over = useCount ? probOverPoisson(line, proj.mean) : probOverNormal(line, proj.mean, proj.sd);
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
  if (streak >= 3) p += Math.min(0.03, 0.006 * (streak - 2));
  if (oppositeStreak >= 3) p -= Math.min(0.03, 0.006 * (oppositeStreak - 2));
  return { modelProb: clamp(p, 0.01, 0.985), distProb, empiricalProb, sample: values.length };
}
