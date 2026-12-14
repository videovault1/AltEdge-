// What the market says about a whole ladder, not just one price.
//
// Each book's two-way prices (an over and its under, or a spread and the other side) are de-vigged and
// turned into a curve for the stat: where the market centres it and how wide. Every rung, including
// alternate lines priced on one side only, then gets the market's fair chance from that curve. A book
// whose alternate price is better than the curve says is a real price edge (line shopping); a rung
// priced worse is not, however good the stats look.
import type { MarketLine, OutcomePrice, Side } from './types';
import { americanToDecimal, impliedProb, normalCdf, probOverNormal, probOverPoisson } from './math';

/**
 * Power de-vig: raise both implied chances to the same power so they sum to 1. Unlike the proportional
 * method it puts more of the hold on the longer price, which fits the favourite-longshot bias.
 */
export function devigPower(price: number, opposing: number): number {
  const a = impliedProb(price);
  const b = impliedProb(opposing);
  if (!(a > 0 && b > 0) || a + b <= 1) return a / (a + b);
  let lo = 1;
  let hi = 10;
  for (let i = 0; i < 60; i++) {
    const k = (lo + hi) / 2;
    if (a ** k + b ** k > 1) lo = k;
    else hi = k;
  }
  return a ** ((lo + hi) / 2);
}

/** Inverse of the standard normal CDF (bisection on normalCdf; plenty fast for a few hundred calls). */
export function normalInv(p: number): number {
  const q = Math.min(1 - 1e-9, Math.max(1e-9, p));
  let lo = -9;
  let hi = 9;
  for (let i = 0; i < 70; i++) {
    const mid = (lo + hi) / 2;
    if (normalCdf(mid) < q) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** The rate that gives P(X > line) = p for a Poisson count. */
export function poissonRateFor(line: number, pOver: number): number {
  let lo = 1e-4;
  let hi = Math.max(5, line * 4 + 10);
  for (let i = 0; i < 70; i++) {
    const mid = (lo + hi) / 2;
    if (probOverPoisson(line, mid) < pOver) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

export type CurveKind = 'normal' | 'poisson' | 'lognormal' | 'nfl_margin';

/**
 * Which curve fits a stat: Poisson for small counts, lognormal for NFL yardage (right-skewed: far overs
 * hit about twice as often as a normal curve says), a key-number curve for NFL margins (games land on
 * 3 and 7 far more than a smooth curve allows: ~15% of games end on 3 vs ~6%), normal otherwise.
 */
export function curveKind(sport: string, statKey: string, count: boolean): CurveKind {
  if (count) return 'poisson';
  if (sport === 'nfl' && statKey === 'margin') return 'nfl_margin';
  if (sport === 'nfl' && ['reception_yds', 'rush_yds', 'rush_reception_yds', 'pass_yds'].includes(statKey)) return 'lognormal';
  return 'normal';
}

/**
 * How much more (or less) often NFL games end on each final margin than a smooth curve (sd 13.5) says:
 * about 15% of games land on 3 against ~5.8% on the curve, 7 about 1.8x, 10 and 14 about 1.3x, while
 * ties, 1, 2, 5, 9, 12 and 15 are rarer than the curve. Rounded from long-run NFL margin frequencies.
 */
const NFL_KEY: Record<number, number> = {
  0: 0.1, 1: 0.72, 2: 0.66, 3: 2.65, 4: 0.94, 5: 0.62, 6: 1.12, 7: 1.8, 8: 0.78, 9: 0.52, 10: 1.27, 11: 0.65, 12: 0.5, 13: 0.72,
  14: 1.33, 15: 0.52, 16: 0.72, 17: 1.24, 18: 0.82, 19: 0.56, 20: 0.82, 21: 1.45, 22: 0.55, 23: 0.66, 24: 1.07, 25: 0.85, 26: 0.66,
  27: 1.1, 28: 1.6,
};
/** NFL final margin around the spread: the long-run spread is about 13.5 points. */
export const NFL_MARGIN_SD = 13.5;

/** Over / push / under for a margin line on the key-number curve centred at c (the team's expected margin). */
export function nflMarginSplit(line: number, c: number, sd = NFL_MARGIN_SD): { over: number; push: number; under: number } {
  let total = 0;
  let over = 0;
  let push = 0;
  for (let k = -80; k <= 80; k++) {
    const z = (k - c) / sd;
    const w = Math.exp(-0.5 * z * z) * (NFL_KEY[Math.abs(k)] ?? 1);
    total += w;
    if (k > line) over += w;
    else if (k === line) push += w;
  }
  if (!(total > 0)) return { over: 0.5, push: 0, under: 0.5 };
  return { over: over / total, push: push / total, under: 1 - (over + push) / total };
}

/** P(margin > line), and for whole-number lines the chance with pushes taken out (how books price them). */
export function nflMarginOver(line: number, c: number, sd = NFL_MARGIN_SD, noPush = false): number {
  const s = nflMarginSplit(line, c, sd);
  return noPush && s.push > 0 ? s.over / (s.over + s.under) : s.over;
}

function lognormalOver(line: number, median: number, s: number): number {
  if (line <= 0) return 1;
  return 1 - normalCdf((Math.log(line) - Math.log(median)) / s);
}

/** Log-scale spread of a lognormal with this median and standard deviation. */
function logSpread(median: number, sd: number): number {
  const r = (sd / Math.max(1, median)) ** 2;
  const u = (1 + Math.sqrt(1 + 4 * r)) / 2;
  return Math.sqrt(Math.log(u));
}

export interface MarketCurve {
  kind: CurveKind;
  /** Normal / key-number: the curve's centre. Lognormal: the median. Poisson: the rate. */
  center: number;
  sd: number;
  /** Two-way prices that went into it. */
  quotes: number;
  books: number;
}

interface Quote {
  point: number;
  pOver: number;
  weight: number;
  book: string;
}

/** Every book's two-way quote on the ladder, as a no-vig chance of going over each line. */
export function twoWayQuotes(ladder: MarketLine[]): Quote[] {
  const quotes: Quote[] = [];
  for (const l of ladder) {
    if (l.modelPriced) continue;
    for (const pr of l.prices as OutcomePrice[]) {
      if (pr.opposingPrice === undefined) continue;
      const fairSide = devigPower(pr.price, pr.opposingPrice);
      const pOver = l.side === 'Over' ? fairSide : 1 - fairSide;
      if (!(pOver > 0.04 && pOver < 0.96)) continue;
      // Near-even quotes pin the centre best; lopsided ones mostly add width information.
      quotes.push({ point: l.point, pOver, weight: 4 * pOver * (1 - pOver), book: pr.book });
    }
  }
  return quotes;
}

/**
 * Fits the market's curve for one subject and stat from its two-way quotes.
 * Normal stats: each quote gives a centre (line + sd * z); with quotes at two or more distinct lines the
 * width is fitted too (blended with the stats model's width, and kept within 0.6x-1.6x of it).
 * Poisson counts: each quote gives a rate.
 */
export function fitMarketCurve(ladder: MarketLine[], modelSd: number, count: boolean, kind: CurveKind = count ? 'poisson' : 'normal'): MarketCurve | undefined {
  const quotes = twoWayQuotes(ladder);
  if (!quotes.length) return undefined;
  const books = new Set(quotes.map((q) => q.book)).size;
  const W = quotes.reduce((s, q) => s + q.weight, 0);
  if (kind === 'nfl_margin') {
    // Each quote (spread or moneyline) gives the expected margin that reproduces it on the key-number curve.
    const centerFor = (q: Quote) => {
      let lo = -60;
      let hi = 60;
      for (let i = 0; i < 50; i++) {
        const mid = (lo + hi) / 2;
        if (nflMarginOver(q.point, mid, NFL_MARGIN_SD, true) < q.pOver) lo = mid;
        else hi = mid;
      }
      return (lo + hi) / 2;
    };
    const center = quotes.reduce((s, q) => s + q.weight * centerFor(q), 0) / W;
    return { kind, center, sd: NFL_MARGIN_SD, quotes: quotes.length, books };
  }
  if (kind === 'lognormal' && quotes.every((q) => q.point >= 5)) {
    // Median from each quote (ln M = ln L + s * z), with the log-spread set by the model's width.
    let median = quotes.reduce((s, q) => s + q.weight * (q.point + modelSd * normalInv(q.pOver)), 0) / W;
    let s = logSpread(Math.max(5, median), modelSd);
    for (let i = 0; i < 2; i++) {
      median = Math.exp(quotes.reduce((t, q) => t + q.weight * (Math.log(q.point) + s * normalInv(q.pOver)), 0) / W);
      s = logSpread(median, modelSd);
    }
    return { kind, center: median, sd: s, quotes: quotes.length, books };
  }
  if (kind === 'poisson') {
    const rate = quotes.reduce((s, q) => s + q.weight * poissonRateFor(q.point, q.pOver), 0) / W;
    return { kind: 'poisson', center: rate, sd: Math.sqrt(rate), quotes: quotes.length, books };
  }
  let sd = modelSd;
  const distinct = new Set(quotes.map((q) => q.point));
  if (distinct.size >= 2) {
    // Weighted regression of line on z = normalInv(pOver): line = centre - sd * z, so the slope is -sd.
    const zs = quotes.map((q) => normalInv(q.pOver));
    const zBar = quotes.reduce((s, q, i) => s + q.weight * zs[i], 0) / W;
    const lBar = quotes.reduce((s, q) => s + q.weight * q.point, 0) / W;
    const sxx = quotes.reduce((s, q, i) => s + q.weight * (zs[i] - zBar) ** 2, 0);
    const sxy = quotes.reduce((s, q, i) => s + q.weight * (zs[i] - zBar) * (q.point - lBar), 0);
    if (sxx > 0.05) {
      const fitted = -sxy / sxx;
      if (fitted > 0) sd = Math.min(1.6 * modelSd, Math.max(0.6 * modelSd, 0.5 * modelSd + 0.5 * fitted));
    }
  }
  const center = quotes.reduce((s, q) => s + q.weight * (q.point + sd * normalInv(q.pOver)), 0) / W;
  return { kind: 'normal', center, sd, quotes: quotes.length, books };
}

/** The market's fair chance for one rung. */
export function marketProb(curve: MarketCurve, line: number, side: Side): number {
  const over =
    curve.kind === 'poisson'
      ? probOverPoisson(line, curve.center)
      : curve.kind === 'lognormal'
        ? lognormalOver(line, curve.center, curve.sd)
        : curve.kind === 'nfl_margin'
          ? nflMarginOver(line, curve.center, curve.sd, true)
          : probOverNormal(line, curve.center, curve.sd);
  return side === 'Over' ? over : 1 - over;
}

/** Expected value of a price at a fair chance: +0.05 = +5% per unit staked. */
export function evAt(price: number, p: number): number {
  return p * americanToDecimal(price) - 1;
}
