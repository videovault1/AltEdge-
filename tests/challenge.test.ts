// Daily Challenge: safest ~-500 pick (1-2 legs, no player overs) and the rollover run.
import assert from 'node:assert/strict';
import { CHALLENGE, challengeEligible, challengeRun, challengeTicket, expectedRide, goalAmount, honestDailyProb, oneIn, onPace, pickChallenge } from '../lib/engine/challenge';
import { americanToDecimal } from '../lib/engine/math';
import type { CandidateLeg } from '../lib/engine/types';

const soon = new Date(Date.now() + 5 * 3600e3).toISOString();
let n = 0;
const leg = (o: Partial<CandidateLeg>): CandidateLeg =>
  ({
    id: `l${n++}`, sport: 'nba', oddsEventId: 'g1', commenceTime: soon, matchup: 'A @ B',
    homeTeam: { espnId: '1', name: 'B', abbr: 'B' }, awayTeam: { espnId: '2', name: 'A', abbr: 'A' }, marketKey: 'm', marketLabel: 'm', selection: 's',
    lineType: 'alt', pricing: 'book', subjectType: 'team', subjectName: 'B', statKey: 'margin', side: 'Over', line: -3.5, price: -500, book: 'dk',
    impliedProb: 0.833, modelProb: 0.84, edge: 0.007, ev: 0.01, projection: 5, stdev: 10, sample: 40, hitL5: { hits: 4, games: 5 },
    hitL10: { hits: 8, games: 10 }, hitSeason: { hits: 20, games: 30 }, h2h: { hits: 0, games: 0 }, streak: 2, oppositeStreak: 0, confidence: 1,
    riskClass: 'anchor', hiddenHitRate: false, reasons: ['r'], flags: [], ...o,
  }) as CandidateLeg;

// Eligibility: team/game lines and player unders only, book-priced, not started, likely enough.
assert.ok(challengeEligible(leg({})));
assert.ok(!challengeEligible(leg({ subjectType: 'player', statKey: 'points', side: 'Over' })), 'no player overs');
assert.ok(challengeEligible(leg({ subjectType: 'player', statKey: 'points', side: 'Under' })), 'player unders are fine');
assert.ok(!challengeEligible(leg({ pricing: 'model' })), 'needs a real book price');
assert.ok(!challengeEligible(leg({ commenceTime: new Date(Date.now() - 60e3).toISOString() })), 'not started');
assert.ok(!challengeEligible(leg({ modelProb: 0.7 })));
assert.ok(!challengeEligible(leg({ sport: 'mma' })));

// Picks the most likely play near -500: a single -500 at 84%, or a pair of -1100s at 92% x 92% = 84.6%.
const pool = [
  leg({ id: 'single', price: -500, modelProb: 0.84 }),
  leg({ id: 'over', subjectType: 'player', statKey: 'points', side: 'Over', price: -500, modelProb: 0.95 }),
  leg({ id: 'a', oddsEventId: 'g2', subjectName: 'C', price: -1100, modelProb: 0.92 }),
  leg({ id: 'b', oddsEventId: 'g3', subjectName: 'D', statKey: 'game_points', subjectType: 'game', price: -1100, modelProb: 0.92 }),
  leg({ id: 'c', oddsEventId: 'g2', subjectName: 'E', price: -1100, modelProb: 0.93 }),
  leg({ id: 'too-short', oddsEventId: 'g4', price: -2500, modelProb: 0.97 }),
];
const pick = pickChallenge(pool)!;
assert.ok(pick, 'found a pick');
assert.ok(pick.legs.length === 2 && pick.legs.every((l) => l.id !== 'over'), `pair beats the single: ${pick.legs.map((l) => l.id)}`);
assert.notEqual(pick.legs[0].oddsEventId, pick.legs[1].oddsEventId, 'two different games');
assert.ok(pick.decimal >= CHALLENGE.minDecimal && pick.decimal <= CHALLENGE.maxDecimal, `price ${pick.decimal}`);
const t = challengeTicket(pick);
assert.equal(t.legs.length, 2);
assert.ok(Math.abs(americanToDecimal(t.americanOdds) - pick.decimal) < 0.02);
assert.equal(pickChallenge([leg({ price: -200 })]), undefined, 'nothing near -500, no pick');
// A pair has to clear the single by more than the parlay penalty; a main-market single wins ties.
const close = [
  leg({ id: 'single', price: -500, modelProb: 0.852 }),
  leg({ id: 'a', oddsEventId: 'g2', subjectName: 'C', price: -1100, modelProb: 0.925 }),
  leg({ id: 'b', oddsEventId: 'g3', subjectName: 'D', statKey: 'game_points', subjectType: 'game', price: -1100, modelProb: 0.925 }),
];
assert.equal(pickChallenge(close)!.legs.map((l) => l.id).join(), 'single', '85.6% pair vs 85.2% single: take the single');
const tie = [leg({ id: 'alt', price: -500, modelProb: 0.84 }), leg({ id: 'main', oddsEventId: 'g9', lineType: 'main', price: -500, modelProb: 0.837 })];
assert.equal(pickChallenge(tie)!.legs[0].id, 'main', 'main market over an alternate rung at nearly the same chance');

// The run: wins multiply, pushes carry, a loss starts over.
const run = challengeRun([
  { date: '2026-12-01', status: 'won', decimal: 1.2 },
  { date: '2026-12-02', status: 'won', decimal: 1.2 },
  { date: '2026-12-03', status: 'lost', decimal: 1.2 },
  { date: '2026-12-04', status: 'won', decimal: 1.21 },
  { date: '2026-12-05', status: 'push', decimal: 1.2 },
  { date: '2026-12-06', status: 'won', decimal: 1.2, settledDecimal: 1.1 },
]);
assert.equal(run.streak, 2);
assert.equal(run.best, 2);
assert.ok(Math.abs(run.multiplier - 1.21 * 1.1) < 1e-9, 'voided leg pays less');
assert.equal(run.runStart, '2026-12-04');
assert.deepEqual([run.wins, run.losses], [4, 1]);

// Goals at -500 a day.
assert.equal(Math.round(goalAmount(10, 10) * 100) / 100, 61.92);
assert.equal(Math.round(goalAmount(10, 20) * 100) / 100, 383.38);
assert.equal(Math.round(goalAmount(10, 30) * 100) / 100, 2373.76);
assert.equal(Math.round(goalAmount(1000, 10)), 6192);
assert.ok(Math.abs(onPace(10, run, 10) - 10 * 1.21 * 1.1 * 1.2 ** 8) < 1e-9);
assert.equal(oneIn(0.85, 10), 5);
assert.ok(Math.abs(expectedRide(0.8, 30) - 0.294) < 0.005, 'at 80% a day the average 30-day ride keeps ~29% of the stake');
assert.equal(honestDailyProb([], 0, 0), 0.82);
assert.equal(honestDailyProb([0.95, 0.93], 0, 0), 0.85, 'never quotes more than 85% a day');
assert.ok(honestDailyProb([0.84], 5, 5) < 0.75, 'a bad record pulls the quote down');
assert.ok(oneIn(0.85, 30) > 100);

console.log(`Challenge tests passed. Pick: ${pick.legs.map((l) => l.id).join(' + ')} at ${t.americanOdds} (${(pick.prob * 100).toFixed(1)}%)`);
