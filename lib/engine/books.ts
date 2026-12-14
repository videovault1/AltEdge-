// Re-pricing legs for the app a member bets on.
import { priceAt, SPORTSBOOKS, type BookOption, type Sportsbook } from '../books';
import { americanToDecimal, impliedProb } from './math';
import type { CandidateLeg } from './types';

/**
 * The leg as it stands on one app: that app's price (and the edge and payout that go with it), or null when
 * the app doesn't carry the line. Legs without per-app prices (model lines, older pools) pass through as is.
 */
export function atBook(l: CandidateLeg, book: Sportsbook): CandidateLeg | null {
  if (l.pricing !== 'book' || !l.odds) return l;
  const price = priceAt(l.odds, book);
  if (price === undefined) return null;
  if (price === l.price && l.book === book.name) return l;
  const implied = impliedProb(price);
  return { ...l, price, book: book.name, impliedProb: implied, edge: l.modelProb - implied, ev: l.modelProb * americanToDecimal(price) - 1 };
}

/** Only the lines this app carries, at its prices. No app chosen = every line at the best price. */
export function poolAtBook(legs: CandidateLeg[], book: Sportsbook | null | undefined): CandidateLeg[] {
  if (!book) return legs;
  const out: CandidateLeg[] = [];
  for (const l of legs) {
    const b = atBook(l, book);
    if (b) out.push(b);
  }
  return out;
}

/** How far a substitute line may sit from the pick: about 12% of the line, at least 1.5. */
function maxGap(line: number): number {
  return Math.max(1.5, Math.abs(line) * 0.12);
}

/**
 * For each app: the pick's own line at that app's price, or, if the app doesn't carry it, the closest line it
 * does carry on the same player / team and side (ties go to the safer one). Saved with official picks so a
 * member sees the ticket as it stands on their app.
 */
export function bookOptions(leg: CandidateLeg, pool: CandidateLeg[]): Record<string, BookOption> | null {
  if (leg.pricing !== 'book' || !leg.odds) return null;
  const ladder = pool.filter(
    (l) => l.oddsEventId === leg.oddsEventId && l.subjectName === leg.subjectName && l.statKey === leg.statKey && l.side === leg.side && l.odds && l.id !== leg.id,
  );
  const out: Record<string, BookOption> = {};
  for (const b of SPORTSBOOKS) {
    const own = priceAt(leg.odds, b);
    if (own !== undefined) {
      out[b.key] = { price: own };
      continue;
    }
    let best: { l: CandidateLeg; price: number; gap: number } | undefined;
    for (const l of ladder) {
      const price = priceAt(l.odds, b);
      if (price === undefined) continue;
      const gap = Math.abs(l.line - leg.line);
      if (gap > maxGap(leg.line)) continue;
      if (!best || gap < best.gap - 1e-9 || (Math.abs(gap - best.gap) <= 1e-9 && l.modelProb > best.l.modelProb)) best = { l, price, gap };
    }
    if (best) out[b.key] = { price: best.price, line: best.l.line, selection: best.l.selection, modelProb: best.l.modelProb };
  }
  return out;
}
