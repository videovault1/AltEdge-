import type { CandidateLeg } from './types';

/**
 * The stored pool feeds the builder, streak board and ladder. Alt ladders can run 15+ rungs per
 * player stat, so keep only the rungs worth showing: main lines, the two best edges, the
 * highest-paying rung with a live streak, and the safest +edge rung.
 */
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
    keep.push(...pick);
  }
  return keep;
}

