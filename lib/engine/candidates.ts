// Turns live alt lines + game histories into scored candidate legs with reasons.
import {
  STAT_LABELS,
  type CandidateLeg,
  type GameLogEntry,
  type MarketLine,
  type RiskClass,
  type Side,
  type Sport,
  type SubjectContext,
  type TeamRef,
} from './types';
import { curveKind, fitMarketCurve, marketProb } from './market';
import { calibrate, MODEL_TRUST, noVig } from './calibrate';
import { countHits, currentStreak, isCountStat, modelProbability, PARAMS, project } from './features';
import { americanToDecimal, decimalToAmerican, devig, formatAmerican, impliedProb, mean, pct, round } from './math';

/**
 * Model-priced lines (no sportsbook price available) get a target price that builds in this
 * much edge: "worth it at this price or better".
 */
export const MODEL_MARGIN = 0.03;

const lineTypeOf = (l: MarketLine) => l.lineType ?? (l.marketKey.includes('alternate') ? 'alt' : 'main');

export interface EventInput {
  sport: Sport;
  oddsEventId: string;
  espnEventId?: string;
  commenceTime: string;
  homeTeam: TeamRef;
  awayTeam: TeamRef;
  lines: MarketLine[];
  /** Keyed by subjectKey(subjectType, subjectName, statKey). */
  contexts: Map<string, SubjectContext>;
  /** ESPN athlete id (players) or team id (team totals), keyed like contexts. */
  subjectIds: Map<string, string>;
  bookTitles?: Record<string, string>;
}

export function subjectKey(subjectType: string, subjectName: string, statKey: string): string {
  return `${subjectType}|${subjectName.toLowerCase()}|${statKey}`;
}

const MIN_PRICE = -2000;
const MAX_PRICE = 2000;

function bestPrice(line: MarketLine) {
  let best = line.prices[0];
  for (const p of line.prices) if (americanToDecimal(p.price) > americanToDecimal(best.price)) best = p;
  return best;
}

/** Standard ("main") line estimate: the point priced closest to a coin flip. */
export function estimateMainLine(lines: MarketLine[]): number | undefined {
  let bestPoint: number | undefined;
  let bestGap = Infinity;
  for (const l of lines) {
    if (l.side !== 'Over') continue;
    for (const p of l.prices) {
      const prob = p.opposingPrice !== undefined ? devig(p.price, p.opposingPrice) : impliedProb(p.price) - 0.03;
      const gap = Math.abs(prob - 0.5);
      if (gap < bestGap) {
        bestGap = gap;
        bestPoint = l.point;
      }
    }
  }
  return bestGap < 0.12 ? bestPoint : undefined;
}

function riskClassFor(p: number): RiskClass {
  if (p >= 0.8) return 'anchor';
  if (p >= 0.68) return 'core';
  if (p >= 0.55) return 'value';
  return 'longshot';
}

function short(team: TeamRef): string {
  const parts = team.name.split(' ');
  return parts[parts.length - 1] === '76ers' || parts[parts.length - 1] === 'Blazers'
    ? parts.slice(-2).join(' ')
    : parts[parts.length - 1];
}

function teamShort(name: string, home: TeamRef, away: TeamRef): string {
  const team = [home, away].find((t) => t.name.toLowerCase() === name.toLowerCase());
  return team ? short(team) : name;
}

function marketLabel(line: MarketLine, home: TeamRef, away: TeamRef): string {
  const stat = STAT_LABELS[line.statKey] ?? line.statKey;
  if (line.subjectType === 'game') return `${short(away)} @ ${short(home)} ${stat}`;
  if (line.statKey === 'margin') return `${teamShort(line.subjectName, home, away)} ${line.point === 0 ? 'moneyline' : 'spread'}`;
  if (line.subjectType === 'team') return `${teamShort(line.subjectName, home, away)} ${stat}`;
  return `${line.subjectName} ${stat}`;
}

/** Spread lines are stored as "margin Over -point": Lakers -5.5 => margin > 5.5. */
function selectionText(line: MarketLine, home: TeamRef, away: TeamRef): string {
  const stat = STAT_LABELS[line.statKey] ?? line.statKey;
  if (line.statKey === 'margin') {
    const team = teamShort(line.subjectName, home, away);
    if (line.point === 0) return `${team} ML`;
    const spread = -line.point;
    return `${team} ${spread > 0 ? '+' : ''}${spread}`;
  }
  if (line.statKey === 'anytime_td') return `${line.subjectName} anytime TD`;
  if (line.statKey === 'goals' && line.side === 'Over' && line.point === 0.5) return `${line.subjectName} anytime goal`;
  if (line.subjectType === 'game') return `${short(away)}/${short(home)} ${line.side} ${line.point}`;
  if (line.subjectType === 'team') return `${teamShort(line.subjectName, home, away)} team ${line.side} ${line.point}`;
  return `${line.subjectName} ${line.side} ${line.point} ${stat}`;
}

function dedupeByEvent(entries: GameLogEntry[]): GameLogEntry[] {
  const seen = new Set<string>();
  const out: GameLogEntry[] = [];
  for (const e of entries) {
    if (seen.has(e.eventId)) continue;
    seen.add(e.eventId);
    out.push(e);
  }
  return out.sort((a, b) => b.date.localeCompare(a.date));
}

function sideWord(side: Side): string {
  return side === 'Over' ? 'over' : 'under';
}

/** A price this much better than the market's fair chance is treated as stale or a data error and skipped. */
export const MAX_PRICE_GAP = 0.15;

export function buildCandidates(input: EventInput): CandidateLeg[] {
  const { sport, homeTeam, awayTeam } = input;
  const matchup = `${awayTeam.abbr} @ ${homeTeam.abbr}`;
  const params = PARAMS[sport];
  const legs: CandidateLeg[] = [];

  // Group lines by subject+stat so the main line can be estimated per ladder.
  const groups = new Map<string, MarketLine[]>();
  for (const l of input.lines) {
    const k = subjectKey(l.subjectType, l.subjectName, l.statKey);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(l);
  }

  for (const [key, ladder] of groups) {
    const ctx = input.contexts.get(key);
    if (!ctx) continue;
    const subjectType = ladder[0].subjectType;
    const statKey = ladder[0].statKey;

    const history =
      subjectType === 'game' && ctx.secondaryHistory
        ? dedupeByEvent([...ctx.history, ...ctx.secondaryHistory])
        : ctx.history;
    if (history.length < params.minSample) continue;

    const values = history.map((h) => h.value);
    const seasonVals = history.filter((h) => h.season === ctx.currentSeason).map((h) => h.value);
    // For game totals ctx.history is the home team's games, so this is the head-to-head set too.
    const h2hEntries = ctx.history.filter((h) => h.opponentId === ctx.opponent.espnId);
    const h2hVals = h2hEntries.map((h) => h.value);
    const proj = project(ctx, sport, subjectType, statKey);
    // The market's own curve for this ladder, from every book's two-way prices.
    const count = isCountStat(statKey, sport, proj.mean);
    const curve = fitMarketCurve(ladder, proj.sd, count, curveKind(sport, statKey, count));
    const altLadder = ladder.filter((l) => lineTypeOf(l) === 'alt');
    const mainLadder = ladder.filter((l) => lineTypeOf(l) === 'main');
    const mainLine =
      statKey === 'margin'
        ? estimateMainLine(mainLadder.filter((l) => l.point !== 0)) ?? estimateMainLine(altLadder)
        : mainLadder.find((l) => l.side === 'Over')?.point ?? estimateMainLine(altLadder);

    for (const line of ladder) {
      if (!line.prices.length) continue;
      let best = bestPrice(line);
      if (!line.modelPriced && (best.price < MIN_PRICE || best.price > MAX_PRICE)) continue;

      const streakVals = subjectType === 'game' && ctx.secondaryHistory ? null : values;
      let streak: number;
      let oppositeStreak: number;
      const other: Side = line.side === 'Over' ? 'Under' : 'Over';
      if (streakVals) {
        streak = currentStreak(streakVals, line.point, line.side);
        oppositeStreak = currentStreak(streakVals, line.point, other);
      } else {
        const a = ctx.history.map((h) => h.value);
        const b = ctx.secondaryHistory!.map((h) => h.value);
        streak = Math.min(currentStreak(a, line.point, line.side), currentStreak(b, line.point, line.side));
        oppositeStreak = Math.min(currentStreak(a, line.point, other), currentStreak(b, line.point, other));
      }

      const model = modelProbability(values, line.point, line.side, statKey, proj, sport, streak, oppositeStreak);
      let p = model.modelProb;
      const fullSample = params.minSample * 2;
      const trust = MODEL_TRUST[sport][subjectType];
      let fairPrice: number | undefined;
      if (line.modelPriced) {
        // No book price: shrink small samples toward a coin flip, then toward how often the line
        // actually cleared (no market to lean on), then price it ourselves.
        if (values.length < fullSample) p = 0.5 + (p - 0.5) * (values.length / fullSample);
        const cleared = countHits(seasonVals.length >= 8 ? seasonVals : values.slice(0, 20), line.point, line.side);
        p = calibrate(p, (cleared.hits + 1) / (cleared.games + 2), trust);
        fairPrice = decimalToAmerican(1 / p);
        const target = decimalToAmerican(1 / Math.max(0.02, p - MODEL_MARGIN));
        if (target < MIN_PRICE || target > MAX_PRICE) continue;
        best = { book: 'Model', price: target };
      }
      const implied = impliedProb(best.price);
      const fair = best.opposingPrice !== undefined ? devig(best.price, best.opposingPrice) : undefined;

      // Small samples: pull the model back toward the market.
      if (!line.modelPriced && values.length < fullSample) p = implied + (p - implied) * (values.length / fullSample);
      // Then anchor to the market: the consensus curve's fair chance for this exact rung (or this price's own
      // no-vig chance when no book quotes both sides), plus only the trusted part of the model's disagreement.
      const statsModel = model.modelProb;
      const marketP = line.modelPriced ? undefined : curve ? marketProb(curve, line.point, line.side) : (fair ?? noVig(implied, lineTypeOf(line)));
      // A price far better than the whole market is almost always stale or a data error.
      if (marketP !== undefined && marketP - implied > MAX_PRICE_GAP) continue;
      if (marketP !== undefined) p = calibrate(p, marketP, trust);

      const dec = americanToDecimal(best.price);
      const edge = p - implied;
      const ev = p * dec - 1;

      const hitL5 = countHits(values.slice(0, 5), line.point, line.side);
      const hitL10 = countHits(values.slice(0, 10), line.point, line.side);
      const hitSeason = countHits(seasonVals, line.point, line.side);
      const h2h = { ...countHits(h2hVals, line.point, line.side), avg: h2hVals.length ? mean(h2hVals) : undefined };

      const stretched =
        mainLine !== undefined &&
        ((line.side === 'Over' && line.point > mainLine) || (line.side === 'Under' && line.point < mainLine));
      const bestRecentRate = Math.max(
        hitL10.games ? hitL10.hits / hitL10.games : 0,
        hitSeason.games >= 8 ? hitSeason.hits / hitSeason.games : 0,
      );
      const hiddenHitRate =
        best.price >= 120 && stretched && bestRecentRate >= implied + 0.12 && (line.modelPriced || edge > 0.03);

      const flags: string[] = [...proj.notes];
      const l5 = mean(values.slice(0, 5));
      if (proj.sd > 0 && Math.abs(l5 - proj.seasonAvg) > proj.sd * 0.6 && values.length >= 8) {
        flags.push(`${l5 > proj.seasonAvg ? 'Hot' : 'Cold'} lately: ${round(l5)} a game over the last 5, vs ${round(proj.seasonAvg)} for the season`);
      }
      if (subjectType === 'player') {
        const mins = history.slice(0, 5).map((h) => h.minutes ?? 0).filter((m) => m > 0);
        const seasonMins = history
          .filter((h) => h.season === ctx.currentSeason)
          .map((h) => h.minutes ?? 0)
          .filter((m) => m > 0);
        if (mins.length >= 3 && seasonMins.length >= 8) {
          const d = mean(mins) - mean(seasonMins);
          if (Math.abs(d) >= 3) flags.push(`Playing ${d > 0 ? 'more' : 'less'} lately: ${round(mean(mins))} minutes over the last 5, vs ${round(mean(seasonMins))} this season`);
        }
      }

      const stat = STAT_LABELS[statKey] ?? statKey;
      const lineWord =
        statKey === 'margin'
          ? line.point === 0
            ? 'won outright'
            : `covered ${-line.point > 0 ? '+' : ''}${-line.point}`
          : `${sideWord(line.side)} ${line.point}`;
      const bookName = input.bookTitles?.[best.book] ?? best.book;
      const reasons = explainLine({
        line,
        statKey,
        subjectType,
        stat,
        name: line.subjectName,
        team: teamShort(line.subjectName, homeTeam, awayTeam),
        opp: short(ctx.opponent),
        homeTeam,
        awayTeam,
        proj,
        p,
        statsModel,
        marketP,
        marketBooks: curve?.books,
        fairPrice,
        price: best.price,
        bookName,
        offered: line.prices.length,
        hitL10,
        hitSeason,
        streak,
        oppositeStreak,
        other,
        h2h,
        oppDefense: ctx.oppDefense,
        isHome: ctx.isHome,
        mainLine,
        hiddenHitRate,
        bestRecentRate,
        implied,
      });

      legs.push({
        id: `${input.oddsEventId}|${line.marketKey}|${line.subjectName}|${line.side}|${line.point}`,
        sport,
        oddsEventId: input.oddsEventId,
        espnEventId: input.espnEventId,
        commenceTime: input.commenceTime,
        matchup,
        homeTeam,
        awayTeam,
        marketKey: line.marketKey,
        marketLabel: marketLabel(line, homeTeam, awayTeam),
        selection: selectionText(line, homeTeam, awayTeam),
        lineType: lineTypeOf(line),
        pricing: line.modelPriced ? 'model' : 'book',
        fairPrice,
        subjectType,
        subjectName: line.subjectName,
        subjectEspnId: input.subjectIds.get(key),
        statKey,
        side: line.side,
        line: line.point,
        mainLine,
        price: best.price,
        book: line.modelPriced ? 'Model line' : bookName,
        books: line.modelPriced ? undefined : line.prices.length,
        odds: line.modelPriced ? undefined : Object.fromEntries(line.prices.map((pr) => [pr.book, pr.price])),
        impliedProb: implied,
        fairProb: marketP ?? fair,
        modelProb: p,
        edge,
        ev,
        projection: proj.mean,
        stdev: proj.sd,
        sample: values.length,
        hitL5,
        hitL10,
        hitSeason,
        h2h,
        streak,
        oppositeStreak,
        confidence: Math.min(1, values.length / (params.minSample * 5)) * (h2h.games >= 2 ? 1 : 0.85),
        riskClass: riskClassFor(p),
        hiddenHitRate,
        reasons,
        flags,
      });
    }
  }
  return legs;
}

// ---------- plain-English reasons ----------

const UNIT_WORDS: Record<string, [string, string]> = {
  min: ['minutes', 'minute'],
  'min TOI': ['minutes of ice time', 'minute'],
  targets: ['targets', 'target'],
  carries: ['carries', 'carry'],
  attempts: ['pass attempts', 'attempt'],
  touches: ['touches', 'touch'],
};

/** Big numbers whole (212, not 212.4); small ones to one decimal (3.5 rebounds). */
const nice = (x: number) => (Math.abs(x) >= 20 ? Math.round(x) : round(x, 1));
const signed = (x: number) => `${x > 0 ? '+' : ''}${nice(x)}`;

/**
 * Why a line is (or isn't) a good bet, in plain English: what we expect and how much room that leaves, how likely
 * we think it is, what the sportsbooks say, how often it has actually hit, and the matchup. First line is the headline.
 */
export function explainLine(x: {
  line: MarketLine;
  statKey: string;
  subjectType: 'player' | 'team' | 'game';
  stat: string;
  name: string;
  team: string;
  opp: string;
  homeTeam: TeamRef;
  awayTeam: TeamRef;
  proj: { mean: number; venueAvg?: number; allAvg: number; volume?: { units: number; rate: number; unit: string; mean: number } };
  p: number;
  statsModel: number;
  marketP?: number;
  marketBooks?: number;
  fairPrice?: number;
  price: number;
  bookName: string;
  offered: number;
  hitL10: { hits: number; games: number };
  hitSeason: { hits: number; games: number };
  streak: number;
  oppositeStreak: number;
  other: Side;
  h2h: { hits: number; games: number; avg?: number };
  oppDefense?: { games: number; allowedAvg: number; leagueAvg: number };
  isHome: boolean;
  mainLine?: number;
  hiddenHitRate: boolean;
  bestRecentRate: number;
  implied: number;
}): string[] {
  const { line, statKey, subjectType, proj } = x;
  const pt = line.point;
  const side = sideWord(line.side);
  const m = proj.mean;
  const out: string[] = [];

  // 1. What we expect, and how much room the line leaves.
  let lead: string;
  if (statKey === 'margin') {
    const team = `the ${x.team}`;
    if (pt === 0) {
      lead = m > 0 ? `We have ${team} winning by about ${nice(m)}.` : `We have ${team} losing by about ${nice(-m)}, so this needs an upset.`;
    } else if (pt > 0) {
      const room = m - pt;
      lead =
        `We have ${team} winning by about ${nice(m)}. Laying ${pt}, they need to win by more than that` +
        (room >= 0 ? `, which leaves about ${nice(room)} points to spare.` : `: about ${nice(-room)} more than we expect.`);
    } else {
      const getting = -pt;
      lead =
        m >= 0
          ? `We have ${team} winning outright by about ${nice(m)}, and they're getting ${getting} points on top of that.`
          : -m < getting
            ? `We have ${team} losing by about ${nice(-m)}, inside the ${getting} points they're getting (about ${nice(getting + m)} to spare).`
            : `We have ${team} losing by about ${nice(-m)}, more than the ${getting} points they're getting.`;
    }
  } else {
    const who =
      subjectType === 'game'
        ? `about ${nice(m)} total points in ${short(x.awayTeam)} at ${short(x.homeTeam)}`
        : subjectType === 'team'
          ? `the ${x.team} to score about ${nice(m)}`
          : `${x.name} for about ${nice(m)} ${x.stat}`;
    const room = line.side === 'Under' ? pt - m : m - pt;
    lead =
      `We project ${who}. ` +
      (room >= 0
        ? `With the line at ${pt}, the ${side} has about ${nice(room)} ${subjectType === 'player' ? x.stat : 'points'} to spare.`
        : `That's ${nice(-room)} ${line.side === 'Under' ? 'over' : 'under'} the ${pt} line, so the ${side} needs ${line.side === 'Under' ? 'a quieter' : 'a bigger'} night than we expect.`);
  }
  const chance = line.modelPriced
    ? ` We make it about ${pct(x.p)} to hit (a fair price of ${formatAmerican(x.fairPrice ?? 0)}). No sportsbook price came through for this line, so it's worth taking at ${formatAmerican(x.price)} or better on your app.`
    : ` Our stats alone say ${pct(x.statsModel)}; checked against the sportsbooks, we put it at ${pct(x.p)} to hit.`;
  out.push(lead + chance);

  // 2. Playing time x production (players).
  if (proj.volume) {
    const v = proj.volume;
    const [many, one] = UNIT_WORDS[v.unit] ?? [v.unit, v.unit];
    out.push(
      `Playing time drives it: about ${round(v.units)} ${many} a game lately, at ${v.rate >= 1 ? round(v.rate, 1) : round(v.rate, 2)} ${x.stat} per ${one}, works out to about ${round(v.mean)}.`,
    );
  }

  // 3. The sportsbooks.
  if (x.marketP !== undefined) {
    out.push(
      (x.marketBooks && x.marketBooks > 1
        ? `The sportsbooks agree: ${x.marketBooks} books' prices put this at about ${pct(x.marketP)} to hit.`
        : `The book's own price puts this at about ${pct(x.marketP)} to hit.`) +
        (x.offered > 1 ? ` It's on ${x.offered} apps; best price ${formatAmerican(x.price)} at ${x.bookName}.` : ` ${formatAmerican(x.price)} at ${x.bookName}.`),
    );
  }

  // 4. How often it has actually hit.
  const did = statKey === 'margin' ? (pt === 0 ? 'won' : 'covered this number') : `gone ${side} ${pt}`;
  if (x.hitL10.games) {
    out.push(
      `${statKey === 'margin' ? `The ${x.team} have` : 'It has'} ${did} in ${x.hitL10.hits} of the last ${x.hitL10.games} games` +
        (x.hitSeason.games ? `, and ${x.hitSeason.hits} of ${x.hitSeason.games} this season.` : '.'),
    );
  }
  if (x.streak >= 3) out.push(statKey === 'margin' ? `${x.streak} straight games ${pt === 0 ? 'won' : 'covering this number'}.` : `${x.streak} straight games ${side} ${pt}.`);
  if (x.oppositeStreak >= 3 && statKey !== 'margin') out.push(`Heads up: the last ${x.oppositeStreak} games all went ${sideWord(x.other)} ${pt}.`);

  // 5. The matchup.
  if (x.h2h.games > 0) {
    out.push(
      statKey === 'margin'
        ? `Against the ${x.opp} the last two seasons: covered ${x.h2h.hits} of ${x.h2h.games}, average margin ${signed(x.h2h.avg ?? 0)}.`
        : `Against the ${x.opp} the last two seasons: ${x.h2h.hits} of ${x.h2h.games} went ${side} ${pt}, averaging ${nice(x.h2h.avg ?? 0)}.`,
    );
  }
  if (x.oppDefense && x.oppDefense.games >= 5 && subjectType !== 'game') {
    const d = x.oppDefense;
    out.push(
      `The ${x.opp} have been giving up ${round(d.allowedAvg)} points a game lately (league average ${round(d.leagueAvg)}), ${
        d.allowedAvg > d.leagueAvg ? 'a softer matchup' : 'a tougher matchup'
      }.`,
    );
  }
  if (proj.venueAvg !== undefined && subjectType !== 'game') {
    out.push(`${x.isHome ? 'At home' : 'On the road'} the average is ${round(proj.venueAvg)}, vs ${round(proj.allAvg)} overall.`);
  }

  // 6. The line itself.
  if (x.mainLine !== undefined && pt !== x.mainLine && statKey !== 'margin' && statKey !== 'anytime_td') {
    const diff = round(Math.abs(pt - x.mainLine));
    const safer = (line.side === 'Under' && pt > x.mainLine) || (line.side === 'Over' && pt < x.mainLine);
    out.push(
      safer
        ? `This is an alternate line, ${diff} past the main line of ${x.mainLine} in your favor: extra cushion, which is why it pays less.`
        : `This is a stretched line, ${diff} past the main line of ${x.mainLine}: it pays more because it's harder to hit.`,
    );
  }
  if (x.hiddenHitRate) {
    out.push(`Big-payout spot: this stretched line has hit ${pct(x.bestRecentRate)} of the time lately, but the price only assumes ${pct(x.implied)}.`);
  }
  return out;
}
