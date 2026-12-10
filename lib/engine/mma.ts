// UFC / MMA lines: fight winner, method of victory, goes the distance and total rounds.
// Built for the Build tab only: MMA never gets premade tickets.
//
// The fight-winner baseline is the books' consensus (de-vigged across books), nudged by form:
// recent results, how losses happened, layoffs. Method, distance and rounds come from both
// fighters' career win/loss methods and recent fight lengths, since books' method markets
// aren't in the odds feed: those are model-priced ("worth it at this price or better").
import type { CandidateLeg, HitCount, OutcomePrice, RiskClass, Side, TeamRef } from './types';
import { americanToDecimal, clamp, decimalToAmerican, devig, formatAmerican, impliedProb, pct, round } from './math';
import { MODEL_MARGIN } from './candidates';

export type FightMethod = 'ko' | 'sub' | 'dec' | 'draw' | 'other';
type WinMethod = 'ko' | 'sub' | 'dec';

export interface FightRecord {
  wins: number;
  losses: number;
  draws: number;
  tkos: number;
  subs: number;
  decs: number;
  tkoLosses: number;
  subLosses: number;
  decLosses: number;
}

export interface PastFight {
  date: string;
  opponentId: string;
  result: 'W' | 'L' | 'D' | 'NC';
  method: FightMethod;
  /** Rounds completed: 2.9 = finished at 4:29 of round 3; a decision counts the full scheduled rounds. */
  duration: number;
  scheduledRounds: number;
}

export interface MmaFighter {
  id: string;
  name: string;
  record?: FightRecord;
  /** Newest first. */
  history: PastFight[];
}

export interface BoutInput {
  oddsEventId: string;
  /** ESPN league:event:competition, used to grade. */
  espnRef: string;
  commenceTime: string;
  scheduledRounds: number;
  weightClass?: string;
  a: MmaFighter;
  b: MmaFighter;
  mlA: OutcomePrice[];
  mlB: OutcomePrice[];
  rounds: { side: Side; point: number; prices: OutcomePrice[] }[];
  bookTitles?: Record<string, string>;
  now?: number;
}

/** Share of UFC wins by method, used when a fighter has few fights on record. */
export const METHOD_PRIOR: Record<WinMethod, number> = { ko: 0.32, sub: 0.19, dec: 0.49 };
const PSEUDO_FIGHTS = 6;
/** When finishes happen, by round, for 3- and 5-round fights. */
const FINISH_BY_ROUND: Record<number, number[]> = { 3: [0.48, 0.31, 0.21], 5: [0.37, 0.25, 0.17, 0.12, 0.09] };
const METHOD_KEY: Record<WinMethod, string> = { ko: 'win_ko', sub: 'win_sub', dec: 'win_dec' };
const METHOD_TEXT: Record<WinMethod, string> = { ko: 'KO/TKO', sub: 'submission', dec: 'decision' };
const MIN_PRICE = -2000;
const MAX_PRICE = 2000;

const lastName = (name: string) => name.trim().split(/\s+/).pop() ?? name;
const counted = (h: PastFight[]) => h.filter((f) => f.result !== 'NC');

function bestPrice(prices: OutcomePrice[]): OutcomePrice | undefined {
  let best: OutcomePrice | undefined;
  for (const p of prices) if (!best || americanToDecimal(p.price) > americanToDecimal(best.price)) best = p;
  return best;
}

/** The books' no-vig probability, averaged across books that price both sides. */
export function consensus(prices: OutcomePrice[]): number | undefined {
  const fair = prices.filter((p) => p.opposingPrice !== undefined).map((p) => devig(p.price, p.opposingPrice!));
  if (!fair.length) return undefined;
  return fair.reduce((s, x) => s + x, 0) / fair.length;
}

/** Recent results, newest weighted most: +1 a win, -1 a loss, -1.25 a loss by stoppage. */
export function formScore(history: PastFight[]): number {
  const fights = counted(history).slice(0, 5);
  let sum = 0;
  let wsum = 0;
  fights.forEach((f, i) => {
    const w = Math.pow(0.8, i);
    const v = f.result === 'W' ? 1 : f.result === 'L' ? (f.method === 'ko' || f.method === 'sub' ? -1.25 : -1) : 0;
    sum += w * v;
    wsum += w;
  });
  return wsum ? sum / wsum : 0;
}

function streakOf(history: PastFight[], hit: (f: PastFight) => boolean): number {
  let n = 0;
  for (const f of counted(history)) {
    if (!hit(f)) break;
    n++;
  }
  return n;
}

function hits(history: PastFight[], hit: (f: PastFight) => boolean, n?: number): HitCount {
  const fights = counted(history).slice(0, n ?? 99);
  return { hits: fights.filter(hit).length, games: fights.length };
}

function daysSinceLast(f: MmaFighter, now: number): number | undefined {
  const last = f.history[0];
  return last ? (now - new Date(last.date).getTime()) / 86400e3 : undefined;
}

/** Fighter A's chance to win: market consensus plus a small, capped form adjustment. */
export function fightWinProb(a: MmaFighter, b: MmaFighter, fairA: number, now = Date.now()): { p: number; notes: string[] } {
  const notes: string[] = [];
  let adj = 0.03 * (formScore(a.history) - formScore(b.history));
  for (const [f, sign] of [
    [a, -1],
    [b, 1],
  ] as const) {
    const days = daysSinceLast(f, now);
    if (days !== undefined && days > 450) {
      adj += sign * 0.015;
      notes.push(`${lastName(f.name)}: long layoff, ${Math.round(days / 30)} months since last fight`);
    }
    const last = f.history[0];
    if (last?.result === 'L' && last.method === 'ko') {
      adj += sign * 0.015;
      notes.push(`${lastName(f.name)} is coming off a KO/TKO loss`);
    }
  }
  // Thin records: trust the market more.
  adj *= Math.min(1, Math.min(counted(a.history).length, counted(b.history).length) / 3);
  return { p: clamp(fairA + clamp(adj, -0.06, 0.06), 0.03, 0.97), notes };
}

function methodCounts(f: MmaFighter, side: 'win' | 'loss'): { counts: Record<WinMethod, number>; total: number } {
  const r = f.record;
  if (r && (side === 'win' ? r.wins : r.losses) > 0) {
    return side === 'win'
      ? { counts: { ko: r.tkos, sub: r.subs, dec: r.decs }, total: r.wins }
      : { counts: { ko: r.tkoLosses, sub: r.subLosses, dec: r.decLosses }, total: r.losses };
  }
  const want = side === 'win' ? 'W' : 'L';
  const fights = f.history.filter((x) => x.result === want && (x.method === 'ko' || x.method === 'sub' || x.method === 'dec'));
  const counts = { ko: 0, sub: 0, dec: 0 };
  for (const x of fights) counts[x.method as WinMethod]++;
  return { counts, total: fights.length };
}

/** If X beats Y, how does it happen? X's career wins and Y's career losses, shrunk to the UFC norm. */
export function methodShares(x: MmaFighter, y: MmaFighter, scheduledRounds: number): Record<WinMethod, number> {
  const blend = ({ counts, total }: { counts: Record<WinMethod, number>; total: number }) => {
    const w = total / (total + PSEUDO_FIGHTS);
    return (m: WinMethod) => w * (total ? counts[m] / total : 0) + (1 - w) * METHOD_PRIOR[m];
  };
  const xw = blend(methodCounts(x, 'win'));
  const yl = blend(methodCounts(y, 'loss'));
  const raw: Record<WinMethod, number> = { ko: (xw('ko') + yl('ko')) / 2, sub: (xw('sub') + yl('sub')) / 2, dec: (xw('dec') + yl('dec')) / 2 };
  if (scheduledRounds >= 5) raw.dec *= 0.85; // five rounds leave more time for a finish
  const total = raw.ko + raw.sub + raw.dec;
  return { ko: raw.ko / total, sub: raw.sub / total, dec: raw.dec / total };
}

function finishCurve(rounds: number): number[] {
  if (FINISH_BY_ROUND[rounds]) return FINISH_BY_ROUND[rounds];
  const raw = Array.from({ length: rounds }, (_, i) => Math.pow(0.65, i));
  const s = raw.reduce((a, b) => a + b, 0);
  return raw.map((x) => x / s);
}

/** P(the fight lasts past `line` rounds), from the chance it goes the distance and when finishes land. */
export function pOverRounds(line: number, pDistance: number, rounds: number): number {
  if (line >= rounds) return 0;
  const curve = finishCurve(rounds);
  let after = 0;
  for (let r = 1; r <= rounds; r++) {
    if (line <= r - 1) after += curve[r - 1];
    else if (line < r) after += curve[r - 1] * (r - line);
  }
  return pDistance + (1 - pDistance) * after;
}

export function expectedRounds(pDistance: number, rounds: number): number {
  const curve = finishCurve(rounds);
  const finishAvg = curve.reduce((s, p, i) => s + p * (i + 0.5), 0);
  return pDistance * rounds + (1 - pDistance) * finishAvg;
}

function riskClassFor(p: number): RiskClass {
  if (p >= 0.8) return 'anchor';
  if (p >= 0.68) return 'core';
  if (p >= 0.55) return 'value';
  return 'longshot';
}

const lastN = (h: PastFight[], n = 5) =>
  counted(h)
    .slice(0, n)
    .map((f) => f.result)
    .join(' ');

export function buildMmaCandidates(input: BoutInput): CandidateLeg[] {
  const { a, b, scheduledRounds: R } = input;
  const now = input.now ?? Date.now();
  const ref = (f: MmaFighter): TeamRef => ({ espnId: f.id, name: f.name, abbr: lastName(f.name) });
  const homeTeam = ref(a);
  const awayTeam = ref(b);
  const matchup = `${lastName(a.name)} vs ${lastName(b.name)}`;

  // 1. Who wins: the market consensus, then form.
  const fairA = consensus(input.mlA) ?? (input.mlB.length ? 1 - (consensus(input.mlB) ?? 0.5) : undefined);
  if (fairA === undefined) return [];
  const win = fightWinProb(a, b, fairA, now);
  const pA = win.p;
  const pB = 1 - pA;
  const shareA = methodShares(a, b, R);
  const shareB = methodShares(b, a, R);
  const pDist = clamp(pA * shareA.dec + pB * shareB.dec + 0.01, 0.03, 0.97);

  // Both fighters' recent fights, for distance and length (a shared past fight counts once).
  const seen = new Set<string>();
  const both: PastFight[] = [];
  for (const [f, list] of [
    [a, a.history],
    [b, b.history],
  ] as const) {
    for (const x of list) {
      const k = `${x.date.slice(0, 10)}|${[f.id, x.opponentId].sort().join('-')}`;
      if (seen.has(k)) continue;
      seen.add(k);
      both.push(x);
    }
  }
  both.sort((x, y) => y.date.localeCompare(x.date));
  const len = (f: PastFight) => Math.min(f.duration, R);
  const wentDistance = (f: PastFight) => f.method === 'dec' || f.method === 'draw';

  const legs: CandidateLeg[] = [];
  const flags = [...win.notes];
  const confidence = Math.min(1, Math.min(counted(a.history).length, counted(b.history).length) / 6);

  const push = (o: {
    marketKey: string;
    marketLabel: string;
    selection: string;
    subjectType: 'player' | 'game';
    subject: MmaFighter | null;
    statKey: string;
    side: Side;
    line: number;
    p: number;
    prices?: OutcomePrice[];
    lineType: 'main' | 'alt';
    projection: number;
    hitL5: HitCount;
    hitL10: HitCount;
    hitSeason: HitCount;
    h2h: HitCount;
    streak: number;
    oppositeStreak: number;
    sample: number;
    reasons: (price: string, model: string) => string[];
    mainLine?: number;
  }) => {
    const p = round(clamp(o.p, 0.01, 0.99), 4);
    const best = o.prices?.length ? bestPrice(o.prices) : undefined;
    let price: number;
    let book: string;
    let fairPrice: number | undefined;
    let fairProb: number | undefined;
    if (best) {
      if (best.price < MIN_PRICE || best.price > MAX_PRICE) return;
      price = best.price;
      book = input.bookTitles?.[best.book] ?? best.book;
      fairProb = best.opposingPrice !== undefined ? devig(best.price, best.opposingPrice) : undefined;
    } else {
      fairPrice = decimalToAmerican(1 / p);
      price = decimalToAmerican(1 / Math.max(0.02, p - MODEL_MARGIN));
      if (price < MIN_PRICE || price > MAX_PRICE) return;
      book = 'Model line';
    }
    const implied = impliedProb(price);
    const dec = americanToDecimal(price);
    const priceText = best
      ? `book ${pct(implied)} at ${formatAmerican(price)} (${book})`
      : `fair ${formatAmerican(fairPrice!)}. No book price pulled: worth it at ${formatAmerican(price)} or better on your book`;
    legs.push({
      id: `${input.oddsEventId}|${o.marketKey}|${o.subject?.name ?? 'Fight'}|${o.side}|${o.line}`,
      sport: 'mma',
      oddsEventId: input.oddsEventId,
      espnEventId: input.espnRef,
      commenceTime: input.commenceTime,
      matchup,
      homeTeam,
      awayTeam,
      marketKey: o.marketKey,
      marketLabel: o.marketLabel,
      selection: o.selection,
      lineType: o.lineType,
      pricing: best ? 'book' : 'model',
      fairPrice,
      subjectType: o.subjectType,
      subjectName: o.subject?.name ?? 'Fight',
      subjectEspnId: o.subject?.id,
      statKey: o.statKey,
      side: o.side,
      line: o.line,
      mainLine: o.mainLine,
      price,
      book,
      impliedProb: implied,
      fairProb,
      modelProb: p,
      edge: p - implied,
      ev: p * dec - 1,
      projection: o.projection,
      stdev: 0,
      sample: o.sample,
      hitL5: o.hitL5,
      hitL10: o.hitL10,
      hitSeason: o.hitSeason,
      h2h: o.h2h,
      streak: o.streak,
      oppositeStreak: o.oppositeStreak,
      confidence,
      riskClass: riskClassFor(p),
      hiddenHitRate: false,
      reasons: o.reasons(priceText, `model ${pct(p)}`),
      flags,
    });
  };

  const recordText = (f: MmaFighter) => (f.record ? `${f.record.wins}-${f.record.losses}-${f.record.draws}` : '');

  // 2. Fight winner and method of victory, for each fighter.
  for (const [me, opp, pWin, prices, share] of [
    [a, b, pA, input.mlA, shareA],
    [b, a, pB, input.mlB, shareB],
  ] as const) {
    const mine = me.history;
    const vsOpp = mine.filter((f) => f.opponentId === opp.id);
    const ws = streakOf(mine, (f) => f.result === 'W');
    const ls = streakOf(mine, (f) => f.result === 'L');
    const r = me.record;
    const finishes = r && r.wins ? (r.tkos + r.subs) / r.wins : undefined;
    const o = opp.record;
    push({
      marketKey: 'h2h',
      marketLabel: `${lastName(me.name)} moneyline`,
      selection: `${me.name} ML`,
      subjectType: 'player',
      subject: me,
      statKey: 'fight_win',
      side: 'Over',
      line: 0.5,
      p: pWin,
      prices,
      lineType: 'main',
      projection: pWin,
      hitL5: hits(mine, (f) => f.result === 'W', 5),
      hitL10: hits(mine, (f) => f.result === 'W', 10),
      hitSeason: hits(mine, (f) => f.result === 'W'),
      h2h: hits(vsOpp, (f) => f.result === 'W'),
      streak: ws,
      oppositeStreak: ls,
      sample: counted(mine).length,
      reasons: (price, model) =>
        [
          `${model[0].toUpperCase()}${model.slice(1)} vs ${price} · market fair ${pct(me === a ? fairA : 1 - fairA)}`,
          [recordText(me) && `Record ${recordText(me)}`, ws >= 2 ? `won ${ws} straight` : ls >= 2 ? `lost ${ls} straight` : '', lastN(mine) && `last ${Math.min(5, counted(mine).length)}: ${lastN(mine)}`]
            .filter(Boolean)
            .join(' · '),
          finishes !== undefined ? `Finishes ${pct(finishes)} of wins (${r!.tkos} KO/TKO, ${r!.subs} sub)` : '',
          o && o.losses ? `${lastName(opp.name)}: ${o.tkoLosses + o.subLosses} of ${o.losses} losses by stoppage` : '',
          vsOpp.length ? `Rematch: ${hits(vsOpp, (f) => f.result === 'W').hits}-${vsOpp.length - hits(vsOpp, (f) => f.result === 'W').hits} in their past meetings` : '',
        ].filter(Boolean),
    });

    for (const m of ['ko', 'sub', 'dec'] as const) {
      const p = pWin * share[m];
      if (p < 0.04) continue;
      const byM = (f: PastFight) => f.result === 'W' && f.method === m;
      const st = streakOf(mine, byM);
      const winCount = r ? { ko: r.tkos, sub: r.subs, dec: r.decs }[m] : undefined;
      const lossCount = o ? { ko: o.tkoLosses, sub: o.subLosses, dec: o.decLosses }[m] : undefined;
      push({
        marketKey: `method_${m}`,
        marketLabel: `${lastName(me.name)} method of victory`,
        selection: `${me.name} by ${METHOD_TEXT[m]}`,
        subjectType: 'player',
        subject: me,
        statKey: METHOD_KEY[m],
        side: 'Over',
        line: 0.5,
        p,
        lineType: 'main',
        projection: p,
        hitL5: hits(mine, byM, 5),
        hitL10: hits(mine, byM, 10),
        hitSeason: hits(mine, byM),
        h2h: hits(vsOpp, byM),
        streak: st,
        oppositeStreak: 0,
        sample: counted(mine).length,
        reasons: (price) =>
          [
            `${lastName(me.name)} wins ${pct(pWin)} (market + form) and ${pct(share[m])} of those by ${METHOD_TEXT[m]} → model ${pct(p)}, ${price}`,
            r && r.wins ? `${winCount} of ${r.wins} career wins by ${METHOD_TEXT[m]}` : '',
            o && o.losses ? `${lastName(opp.name)}: ${lossCount} of ${o.losses} losses by ${METHOD_TEXT[m]}` : '',
            st >= 2 ? `Streak: ${st} straight wins by ${METHOD_TEXT[m]}` : '',
          ].filter(Boolean),
      });
    }
  }

  // 3. Goes the distance (yes / no).
  const distHits = (side: Side) => (f: PastFight) => (side === 'Over' ? wentDistance(f) : !wentDistance(f));
  const empirical = (hit: (f: PastFight) => boolean) => {
    const h = hits(both, hit, 10);
    return h.games >= 4 ? h.hits / h.games : undefined;
  };
  const decRate = (f: MmaFighter) => {
    const h = hits(f.history, wentDistance, 10);
    return h.games ? `${lastName(f.name)} ${h.hits}/${h.games}` : '';
  };
  for (const side of ['Over', 'Under'] as const) {
    const formula = side === 'Over' ? pDist : 1 - pDist;
    const emp = empirical(distHits(side));
    const p = emp === undefined ? formula : 0.7 * formula + 0.3 * emp;
    const st = Math.min(streakOf(a.history, distHits(side)), streakOf(b.history, distHits(side)));
    const other: Side = side === 'Over' ? 'Under' : 'Over';
    push({
      marketKey: 'distance',
      marketLabel: `${matchup} distance`,
      selection: side === 'Over' ? `${matchup} goes the distance` : `${matchup} doesn't go the distance`,
      subjectType: 'game',
      subject: null,
      statKey: 'distance',
      side,
      line: 0.5,
      p,
      lineType: 'main',
      projection: pDist,
      hitL5: hits(both, distHits(side), 5),
      hitL10: hits(both, distHits(side), 10),
      hitSeason: hits(both, distHits(side)),
      h2h: { hits: 0, games: 0 },
      streak: st,
      oppositeStreak: Math.min(streakOf(a.history, distHits(other)), streakOf(b.history, distHits(other))),
      sample: counted(both).length,
      reasons: (price, model) =>
        [
          `${model[0].toUpperCase()}${model.slice(1)} (${R}-round fight), ${price}`,
          `Recent fights that went the distance: ${[decRate(a), decRate(b)].filter(Boolean).join(', ') || 'no history'}`,
          `If ${lastName(a.name)} wins: ${pct(shareA.dec)} by decision · if ${lastName(b.name)} wins: ${pct(shareB.dec)}`,
        ],
    });
  }

  // 4. Total rounds: the books' lines plus model rungs at every half round.
  const expLen = expectedRounds(pDist, R);
  const bookMain = input.rounds.find((l) => l.side === 'Over')?.point;
  const points = new Set<number>([...input.rounds.map((l) => l.point)]);
  for (let x = 1.5; x < R; x += 1) points.add(x);
  for (const point of [...points].sort((x, y) => x - y)) {
    if (point >= R) continue;
    for (const side of ['Over', 'Under'] as const) {
      const book = input.rounds.find((l) => l.side === side && l.point === point);
      const over = pOverRounds(point, pDist, R);
      const formula = side === 'Over' ? over : 1 - over;
      const clears = (f: PastFight) => (side === 'Over' ? len(f) > point : len(f) < point);
      const emp = empirical(clears);
      let p = emp === undefined ? formula : 0.7 * formula + 0.3 * emp;
      const market = book ? consensus(book.prices) : undefined;
      if (market !== undefined) p = 0.5 * p + 0.5 * market; // books price rounds sharply: meet them halfway
      const other = (f: PastFight) => !clears(f);
      const h10 = hits(both, clears, 10);
      push({
        marketKey: book ? 'totals' : 'rounds_model',
        marketLabel: `${matchup} total rounds`,
        selection: `${matchup} ${side} ${point} rounds`,
        subjectType: 'game',
        subject: null,
        statKey: 'rounds',
        side,
        line: point,
        p,
        prices: book?.prices,
        lineType: book ? 'main' : 'alt',
        projection: round(expLen, 2),
        hitL5: hits(both, clears, 5),
        hitL10: h10,
        hitSeason: hits(both, clears),
        h2h: { hits: 0, games: 0 },
        streak: Math.min(streakOf(a.history, clears), streakOf(b.history, clears)),
        oppositeStreak: Math.min(streakOf(a.history, other), streakOf(b.history, other)),
        sample: counted(both).length,
        mainLine: bookMain,
        reasons: (price, model) =>
          [
            `Expected length ~${round(expLen)} of ${R} rounds (goes the distance ${pct(pDist)}) → ${model}, ${price}`,
            h10.games ? `Cleared ${side.toLowerCase()} ${point} in ${h10.hits}/${h10.games} of their recent fights` : '',
            bookMain !== undefined && point !== bookMain ? `Alt line ${round(Math.abs(point - bookMain))} ${point < bookMain ? 'below' : 'above'} the book's ${bookMain}` : '',
          ].filter(Boolean),
      });
    }
  }
  return legs;
}

/** Settles one MMA leg from the bout's result. Undefined until the fight is over. */
export function gradeMmaLeg(
  leg: { statKey: string; side: Side; line: number; subjectId?: string | null },
  r: { completed: boolean; winnerId?: string; method: FightMethod; duration: number },
): { result: 'won' | 'lost' | 'push' | 'void'; actual: number | null } | undefined {
  if (!r.completed) return undefined;
  const noContest = r.method === 'other' && !r.winnerId;
  if (noContest) return { result: 'void', actual: null };
  const wonBy = (m?: WinMethod) => !!leg.subjectId && r.winnerId === leg.subjectId && (!m || r.method === m);
  const yes = (hit: boolean) => ({ result: (hit === (leg.side === 'Over') ? 'won' : 'lost') as 'won' | 'lost', actual: hit ? 1 : 0 });
  switch (leg.statKey) {
    case 'fight_win':
      // Two-way moneylines are refunded on a draw.
      return r.method === 'draw' ? { result: 'void', actual: null } : yes(wonBy());
    case 'win_ko':
      return yes(wonBy('ko'));
    case 'win_sub':
      return yes(wonBy('sub'));
    case 'win_dec':
      return yes(wonBy('dec'));
    case 'distance':
      return yes(r.method === 'dec' || r.method === 'draw');
    case 'rounds': {
      if (r.duration === leg.line) return { result: 'push', actual: r.duration };
      const over = r.duration > leg.line;
      return { result: over === (leg.side === 'Over') ? 'won' : 'lost', actual: r.duration };
    }
    default:
      return undefined;
  }
}
