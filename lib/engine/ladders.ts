// Model ladders: when no sportsbook price is pulled for a stat (free data mode), build the
// alt lines books typically hang (X+ milestones, alt totals, alt spreads) around the subject's
// recent level. The candidate builder then prices each rung from the model.
import type { MarketLine, Side, Sport, SubjectType } from './types';

interface LadderSpec {
  step: number;
  sides: Side[];
  rungs: number; // each side of the centre
  fixed?: number[];
}

export const LADDER_SPECS: Record<string, LadderSpec> = {
  team_points: { step: 4, sides: ['Over', 'Under'], rungs: 3 },
  game_points: { step: 6, sides: ['Over', 'Under'], rungs: 3 },
  margin: { step: 3, sides: ['Over'], rungs: 3 },
  points: { step: 5, sides: ['Over', 'Under'], rungs: 3 },
  rebounds: { step: 2, sides: ['Over', 'Under'], rungs: 3 },
  assists: { step: 2, sides: ['Over', 'Under'], rungs: 3 },
  threes: { step: 1, sides: ['Over', 'Under'], rungs: 2 },
  pra: { step: 5, sides: ['Over', 'Under'], rungs: 3 },
  pr: { step: 4, sides: ['Over', 'Under'], rungs: 3 },
  pa: { step: 4, sides: ['Over', 'Under'], rungs: 3 },
  ra: { step: 2, sides: ['Over', 'Under'], rungs: 3 },
  blocks: { step: 1, sides: ['Over', 'Under'], rungs: 1 },
  steals: { step: 1, sides: ['Over', 'Under'], rungs: 1 },
  turnovers: { step: 1, sides: ['Over', 'Under'], rungs: 1 },
  pass_yds: { step: 25, sides: ['Over', 'Under'], rungs: 3 },
  pass_tds: { step: 1, sides: ['Over'], rungs: 2 },
  pass_completions: { step: 3, sides: ['Over', 'Under'], rungs: 2 },
  rush_yds: { step: 15, sides: ['Over', 'Under'], rungs: 3 },
  receptions: { step: 1, sides: ['Over', 'Under'], rungs: 3 },
  reception_yds: { step: 15, sides: ['Over', 'Under'], rungs: 3 },
  rush_reception_yds: { step: 20, sides: ['Over', 'Under'], rungs: 3 },
  anytime_td: { step: 1, sides: ['Over'], rungs: 0, fixed: [0.5] },
};

/** Hockey numbers are small: goals, puck lines and per-player counts move in ones. */
export const NHL_LADDER_SPECS: Record<string, LadderSpec> = {
  team_points: { step: 1, sides: ['Over', 'Under'], rungs: 2 },
  game_points: { step: 1, sides: ['Over', 'Under'], rungs: 2 },
  margin: { step: 1, sides: ['Over'], rungs: 2 },
  points: { step: 1, sides: ['Over', 'Under'], rungs: 1 },
  goals: { step: 1, sides: ['Over'], rungs: 0, fixed: [0.5] },
  assists: { step: 1, sides: ['Over'], rungs: 0, fixed: [0.5] },
  shots_on_goal: { step: 1, sides: ['Over', 'Under'], rungs: 2 },
  blocked_shots: { step: 1, sides: ['Over', 'Under'], rungs: 1 },
  saves: { step: 3, sides: ['Over', 'Under'], rungs: 2 },
  pp_points: { step: 1, sides: ['Over'], rungs: 0, fixed: [0.5] },
};

export function ladderSpec(statKey: string, sport: Sport = 'nba'): LadderSpec | undefined {
  return sport === 'nhl' ? NHL_LADDER_SPECS[statKey] : LADDER_SPECS[statKey];
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/**
 * Rungs centred on the median of recent games, on .5 lines (no pushes).
 * Players: "X+" milestones (Overs). Totals: both sides. Spreads: each team's cover margins + moneyline.
 */
export function modelLadder(
  subjectType: SubjectType,
  subjectName: string,
  statKey: string,
  recentValues: number[],
  sport: Sport = 'nba',
): MarketLine[] {
  const spec = ladderSpec(statKey, sport);
  if (!spec || recentValues.length < 5) return [];
  const centre = median(recentValues.slice(0, 15));
  let points: number[];
  let mainPoint: number;
  if (spec.fixed) {
    points = spec.fixed;
    mainPoint = spec.fixed[0];
  } else {
    const base = Math.round(centre / spec.step) * spec.step;
    mainPoint = base - 0.5;
    points = [];
    for (let k = -spec.rungs; k <= spec.rungs; k++) {
      const pt = base + k * spec.step - 0.5;
      if (statKey === 'margin' || pt >= 0.5) points.push(pt);
    }
    if (statKey === 'margin') points.push(0); // moneyline
  }
  const lines: MarketLine[] = [];
  for (const point of [...new Set(points)]) {
    for (const side of spec.sides) {
      lines.push({
        marketKey: `model_${statKey}`,
        subjectType,
        subjectName,
        statKey,
        side,
        point,
        prices: [{ book: 'model', price: -110 }], // replaced by the model's own target price
        modelPriced: true,
        lineType: point === mainPoint ? 'main' : 'alt',
      });
    }
  }
  return lines;
}
