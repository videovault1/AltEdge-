// Daily Challenge: safest ~-500 pick (1-2 legs, no player overs) and the rollover run.
import assert from 'node:assert/strict';
import { CHALLENGE, challengeEligible, challengeRun, challengeTicket, expectedRide, goalAmount, honestDailyProb, oneIn, onPace, pickChallenge } from '../lib/engine/challenge';
import { americanToDecimal } from '../lib/engine/math';
import type { CandidateLeg } from '../lib/engine/types';
import { longshotEligible, longshotTicket, pickLongshot } from '../lib/engine/longshot';
import { customEligible, customTicket, memberRun } from '../lib/engine/challenge';
import { atBook, bookOptions, poolAtBook } from '../lib/engine/books';
import { bookByKey } from '../lib/books';
import { legFromCandidate, ticketAtBook, ticketFromEngine } from '../lib/view';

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

// ---------- own picks, member runs, and a member's sportsbook ----------
{
  // Own picks: -500 or shorter, no player overs, max 3, one per game.
  assert.ok(customEligible(leg({ price: -600 })));
  assert.ok(!customEligible(leg({ price: -400 })), '-400 pays too much for the challenge');
  assert.ok(!customEligible(leg({ subjectType: 'player', statKey: 'points', side: 'Over', price: -700 })));
  const own = customTicket([leg({ id: 'x1', oddsEventId: 'e1', price: -600 }), leg({ id: 'x2', oddsEventId: 'e2', price: -800 }), leg({ id: 'x3', oddsEventId: 'e3', price: -900 })]);
  assert.ok(!('error' in own) && own.legs.length === 3);
  assert.ok('error' in customTicket([leg({ oddsEventId: 'e1', price: -600 }), leg({ oddsEventId: 'e1', price: -700 })]), 'one line per game');
  assert.ok('error' in customTicket([1, 2, 3, 4].map((i) => leg({ oddsEventId: `f${i}`, price: -600 }))), 'max 3');

  // A member's run stops at the first loss and keeps showing it.
  const mr = memberRun([
    { date: '2026-12-01', status: 'won', decimal: 1.2 },
    { date: '2026-12-02', status: 'won', decimal: 1.2 },
    { date: '2026-12-03', status: 'lost', decimal: 1.2 },
    { date: '2026-12-04', status: 'won', decimal: 1.2 },
  ]);
  assert.deepEqual([mr.status, mr.streak, mr.lostOn], ['lost', 2, '2026-12-03']);
  assert.ok(Math.abs(mr.multiplier - 1.44) < 1e-9, 'what was riding when it lost');
  assert.equal(memberRun([{ date: '2026-12-05', status: 'pending', decimal: 1.2 }]).status, 'active');

  // Sportsbook: lines the app carries, at its prices; its closest line when it lacks the exact one.
  const hr = bookByKey('hardrock')!;
  const a = leg({ id: 'u23', subjectType: 'player', subjectName: 'P', statKey: 'points', side: 'Under', line: 23.5, price: -400, odds: { fanduel: -400, draftkings: -450 } });
  const b = leg({ id: 'u24', subjectType: 'player', subjectName: 'P', statKey: 'points', side: 'Under', line: 24.5, price: -500, modelProb: 0.86, selection: 'P Under 24.5', odds: { hardrockbet: -520, fanduel: -500 } });
  assert.equal(atBook(a, hr), null, "Hard Rock doesn't carry it");
  assert.equal(atBook(b, hr)!.price, -520);
  assert.equal(atBook(leg({ odds: { hardrockbet_fl: -510, hardrockbet: -530 } }), hr)!.price, -510, 'Florida feed first');
  assert.equal(poolAtBook([a, b], hr).length, 1);
  const opts = bookOptions(a, [a, b])!;
  assert.deepEqual([opts.fanduel?.price, opts.draftkings?.price], [-400, -450]);
  assert.equal(opts.hardrock?.line, 24.5, "Hard Rock's closest line");
  const tv = ticketFromEngine(challengeTicket({ legs: [a] }));
  tv.legs[0].bookOdds = opts;
  const atHr = ticketAtBook(tv, hr);
  assert.ok(atHr.priced && atHr.swapped === 1 && atHr.ticket.legs[0].selection === 'P Under 24.5' && atHr.ticket.americanOdds === -520);
  const caesars = ticketAtBook(tv, bookByKey('caesars'));
  assert.equal(caesars.missing, 1, 'flagged when the app has nothing close');
  assert.equal(legFromCandidate(b).bookOdds?.hardrock?.price, -520);
}
console.log('Own picks, member runs and sportsbook filters passed.');

// ---------- Plus Money Play ----------
{
  const mk = (i: number, price: number, p: number, statKey = 'points', subjectType: 'player' | 'team' | 'game' = 'player') =>
    leg({ id: `ls${i}`, oddsEventId: `ev${i}`, subjectName: `S${i}`, statKey, subjectType, side: 'Over', price, modelProb: p, impliedProb: 100 / (price + 100), edge: p - 100 / (price + 100) });
  const pool = [
    mk(1, 150, 0.44, 'game_points', 'game'),
    mk(2, 160, 0.42, 'game_points', 'game'),
    mk(3, 175, 0.39, 'team_points', 'team'),
    mk(4, 140, 0.43),
    mk(5, 200, 0.35),
    mk(6, 120, 0.47),
    mk(7, 110, 0.49),
    mk(8, 300, 0.24),
    mk(9, -150, 0.62),
  ];
  assert.ok(!longshotEligible(pool[8]), 'favourites are not plus money');
  const pick = pickLongshot(pool)!;
  assert.ok(pick.legs.length >= 4 && pick.legs.length <= 6, `${pick.legs.length} legs`);
  assert.ok(pick.decimal >= 51, `pays ${pick.decimal.toFixed(1)}x`);
  assert.equal(new Set(pick.legs.map((l) => l.oddsEventId)).size, pick.legs.length, 'one per game');
  assert.ok(pick.legs.some((l) => l.statKey === 'game_points'), 'game totals first');
  assert.equal(longshotTicket(pick).legs.length, pick.legs.length);
  console.log(`Plus Money Play: ${pick.legs.length} legs at ${pick.decimal.toFixed(0)}x, 1 in ${Math.round(1 / pick.prob)}`);
}
