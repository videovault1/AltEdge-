import type { CandidateLeg } from './types';

/**
 * The stored pool feeds the builder, streak board and ladder. Alt ladders can run 15+ rungs per
 * player stat, so keep only the rungs worth showing: main lines, the two best edges, the
 * highest-paying rung with a live streak, the safest +edge rung, and the most likely rung per price band.
 */
const PRICE_BANDS: [number, number][] = [
  [-1500, -400],
  [-399, -150],
  [-149, 150],
];
function bandScore(l: CandidateLeg): number {
  const apps = l.books ?? 3;
  return l.modelProb + 0.15 * l.edge + (apps >= 3 ? 0 : apps === 2 ? -0.005 : -0.015);
}

export function trimPool(legs: CandidateLeg[]): CandidateLeg[] {
  const ladders = new Map<string, CandidateLeg[]>();
  for (const l of legs) {
    const k = `${l.oddsEventId}|${l.subjectName}|${l.statKey}|${l.side}`;
    if (!ladders.has(k)) ladders.set(k, []);
    ladders.get(k)!.push(l);
  }
  const keep: CandidateLeg[] = [];
  for (const ladder of ladders.values()) {
    const pick = new Set<CandidateLeg>(ladder.filter((l) => l.lineType === 'main'));
    [...ladder].sort((a, b) => b.edge - a.edge).slice(0, 2).forEach((l) => pick.add(l));
    const streaky = ladder.filter((l) => l.streak >= 3 && l.edge > 0).sort((a, b) => b.price - a.price)[0];
    if (streaky) pick.add(streaky);
    const safest = ladder.filter((l) => l.edge > 0).sort((a, b) => b.modelProb - a.modelProb)[0];
    if (safest) pick.add(safest);
    // The most likely fairly priced rung in each price band (heavy favourite, favourite, near even), preferring
    // lines most apps carry: what the win-first tickets, the Challenge and one-app members draw on.
    for (const [lo, hi] of PRICE_BANDS) {
      const inBand = ladder.filter((l) => l.price >= lo && l.price <= hi && l.edge > -0.04);
      const top = inBand.sort((a, b) => bandScore(b) - bandScore(a))[0];
      if (top) pick.add(top);
    }
    keep.push(...pick);
  }
  return keep;
}

