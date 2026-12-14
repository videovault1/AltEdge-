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
      const priceEdge = marketP !== undefined ? marketP * americanToDecimal(best.price) - 1 : undefined;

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
        flags.push(`Form ${l5 > proj.seasonAvg ? 'up' : 'down'}: ${round(l5)} last 5 vs ${round(proj.seasonAvg)} season`);
      }
      if (subjectType === 'player') {
        const mins = history.slice(0, 5).map((h) => h.minutes ?? 0).filter((m) => m > 0);
        const seasonMins = history
          .filter((h) => h.season === ctx.currentSeason)
          .map((h) => h.minutes ?? 0)
          .filter((m) => m > 0);
        if (mins.length >= 3 && seasonMins.length >= 8) {
          const d = mean(mins) - mean(seasonMins);
          if (Math.abs(d) >= 3) flags.push(`Minutes ${d > 0 ? 'up' : 'down'}: ${round(mean(mins))} last 5 vs ${round(mean(seasonMins))} season`);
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
      const reasons: string[] = [];
      const projText = statKey === 'margin' ? `Projected margin ${round(proj.mean) > 0 ? '+' : ''}${round(proj.mean)}` : `Projection ${round(proj.mean)}`;
      const vsText = statKey === 'margin' ? selectionText(line, homeTeam, awayTeam) : 'line ' + line.point;
      reasons.push(
        line.modelPriced
          ? `${projText} (±${round(proj.sd)}) vs ${vsText} → model ${pct(p)} (fair ${formatAmerican(fairPrice!)}). No book price pulled: worth it at ${formatAmerican(best.price)} or better on your book`
          : `${projText} (±${round(proj.sd)}) vs ${vsText} → stats say ${pct(statsModel)}, market-adjusted ${pct(p)} vs book ${pct(implied)} at ${formatAmerican(best.price)} (${bookName})`,
      );
      if (proj.volume) {
        const v = proj.volume;
        reasons.push(`Opportunity: ~${round(v.units)} ${v.unit} × ${v.rate >= 1 ? round(v.rate, 1) : round(v.rate, 3)} per unit → ${round(v.mean)}`);
      }
      if (curve && priceEdge !== undefined && marketP !== undefined) {
        reasons.push(
          priceEdge >= 0.015
            ? `Price edge: ${bookName} pays ${formatAmerican(best.price)} on a line the ${curve.books}-book market makes ${pct(marketP)} (${priceEdge >= 0 ? '+' : ''}${pct(priceEdge, 1)} expected value)`
            : `Market (${curve.books} book${curve.books === 1 ? '' : 's'}): fair ${pct(marketP)} for this line`,
        );
      }
      reasons.push(
        `${statKey === 'margin' ? 'Has ' + lineWord : 'Cleared ' + lineWord} in ${hitL10.hits}/${hitL10.games} last games` +
          (hitSeason.games ? `, ${hitSeason.hits}/${hitSeason.games} this season` : ''),
      );
      if (streak >= 3) reasons.push(`Streak: ${streak} straight games ${statKey === 'margin' ? lineWord : `${sideWord(line.side)} ${line.point}`}`);
      if (oppositeStreak >= 3 && statKey !== 'margin') reasons.push(`Caution: ${oppositeStreak} straight games ${sideWord(other)} ${line.point}`);
      if (h2h.games > 0) {
        reasons.push(
          `vs ${ctx.opponent.abbr} (last 2 seasons): ${h2h.hits}/${h2h.games} ${statKey === 'margin' ? 'covered' : 'cleared'}, avg ${statKey === 'margin' && (h2h.avg ?? 0) > 0 ? '+' : ''}${round(h2h.avg ?? 0)}`,
        );
      }
      if (ctx.oppDefense && ctx.oppDefense.games >= 5 && subjectType !== 'game') {
        reasons.push(
          `${ctx.opponent.abbr} allowing ${round(ctx.oppDefense.allowedAvg)} pts/g recently (league ${round(ctx.oppDefense.leagueAvg)})`,
        );
      }
      if (proj.venueAvg !== undefined && subjectType !== 'game') {
        reasons.push(`${ctx.isHome ? 'Home' : 'Road'} avg ${round(proj.venueAvg)} vs ${round(proj.allAvg)} overall`);
      }
      if (mainLine !== undefined && line.point !== mainLine && statKey !== 'margin' && statKey !== 'anytime_td') {
        const diff = round(Math.abs(line.point - mainLine));
        reasons.push(`Alt line ${diff} ${line.point < mainLine ? 'below' : 'above'} the main ${stat} line (${mainLine})`);
      }
      if (hiddenHitRate) {
        reasons.push(
          `High-payout setup: this stretched line hit ${pct(bestRecentRate)} recently but pays like ${pct(implied)}`,
        );
      }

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
