// Market-anchored probabilities.
//
// The first 282 graded legs (Dec 2026) showed the raw stats model was overconfident: legs it called
// ~95% hit 78%, ~85% hit 61%, ~75% hit 57%, while the books' implied odds were close to what happened.
// Best fit on those results: keep only part of the model's disagreement with the no-vig price.
// NBA player props kept the most signal, NFL and NHL the least. Re-fit as more results come in.
import type { Sport } from './types';
import { clamp } from './math';

/** Share of the model's disagreement with the market that is trusted, by sport and line type. */
export const MODEL_TRUST: Record<Sport, { player: number; team: number; game: number }> = {
  nba: { player: 0.5, team: 0.35, game: 0.35 },
  nfl: { player: 0.2, team: 0.15, game: 0.15 },
  nhl: { player: 0.25, team: 0.25, game: 0.25 },
  // Fights are already built on the books' consensus (lib/engine/mma.ts).
  mma: { player: 1, team: 1, game: 1 },
};

/** Typical bookmaker hold in a single posted price when the other side isn't available. */
export const HOLD = { main: 0.045, alt: 0.06 };

/** The no-vig chance behind one posted price. */
export function noVig(implied: number, lineType: 'main' | 'alt'): number {
  return implied / (1 + HOLD[lineType]);
}

/** The market's chance plus the trusted part of the model's disagreement. */
export function calibrate(raw: number, market: number, trust: number): number {
  return clamp(market + trust * (raw - market), 0.01, 0.99);
}
