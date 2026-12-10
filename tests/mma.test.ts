// UFC / MMA: ESPN parsing, odds parsing, the fight model, ticket rules and grading.
import assert from 'node:assert/strict';
import { matchBout, methodOf, parseFightOdds, sameFighter, type EspnBout } from '../lib/data/mma';
import {
  buildMmaCandidates,
  consensus,
  fightWinProb,
  formScore,
  gradeMmaLeg,
  methodShares,
  pOverRounds,
  type MmaFighter,
  type PastFight,
} from '../lib/engine/mma';
import { buildCustomTicket, compatible, filterPool, ladderFor, streakBoard } from '../lib/engine/tiers';
import { parseSport, SIDELESS, sideText } from '../lib/engine/types';
import { legFromCandidate, ticketFromEngine, ticketFromRow } from '../lib/view';

// --- ESPN result text and names
assert.equal(methodOf({ name: 'kotko', displayName: 'KO/TKO' }), 'ko');
assert.equal(methodOf({ displayName: 'Submission' }), 'sub');
assert.equal(methodOf({ displayName: 'Decision - Unanimous' }), 'dec');
assert.equal(methodOf({ displayName: 'Draw - Split' }), 'draw');
assert.equal(methodOf({ displayName: 'No Contest' }), 'other');
assert.ok(sameFighter('Jiří Procházka', 'Jiri Prochazka'));
assert.ok(sameFighter('Alex Pereira', 'Alex Poatan Pereira'));
assert.ok(!sameFighter('Alex Pereira', 'Glover Teixeira'));
assert.equal(parseSport('ufc'), 'mma');
assert.equal(parseSport('MMA'), 'mma');

// --- odds: fight winner + total rounds, paired with the other side at each book
const odds = parseFightOdds({
  id: 'ev1',
  commence_time: new Date(Date.now() + 3 * 86400e3).toISOString(),
  home_team: 'Charles Oliveira',
  away_team: 'Diego Lopes',
  bookmakers: [
    { key: 'draftkings', title: 'DraftKings', markets: [
      { key: 'h2h', outcomes: [{ name: 'Charles Oliveira', price: -150 }, { name: 'Diego Lopes', price: 125 }] },
      { key: 'totals', outcomes: [{ name: 'Over', price: -120, point: 2.5 }, { name: 'Under', price: -110, point: 2.5 }] },
    ] },
    { key: 'fanduel', title: 'FanDuel', markets: [{ key: 'h2h', outcomes: [{ name: 'Charles Oliveira', price: -140 }, { name: 'Diego Lopes', price: 118 }] }] },
  ],
});
assert.equal(odds.ml['Charles Oliveira'].length, 2);
assert.equal(odds.ml['Charles Oliveira'][0].opposingPrice, 125);
assert.equal(odds.rounds.length, 2);
const fair = consensus(odds.ml['Charles Oliveira'])!;
assert.ok(fair > 0.55 && fair < 0.6, `consensus ${fair}`);

// --- matching the odds board to ESPN's card
const bout: EspnBout = {
  league: 'ufc', eventId: '600061401', competitionId: '401936150', eventName: 'UFC 335', date: odds.commenceTime, rounds: 5, state: 'pre',
  fighters: [{ id: 'L1', name: 'Diego Lopes' }, { id: 'O1', name: 'Charles Oliveira' }],
};
const m = matchBout(odds, [bout])!;
assert.equal(m.homeIdx, 1, 'Oliveira is ESPN fighter #2');

// --- the fight model
const ago = (days: number) => new Date(Date.now() - days * 86400e3).toISOString();
const fight = (days: number, result: PastFight['result'], method: PastFight['method'], duration: number, opp = 'x' + days): PastFight =>
  ({ date: ago(days), opponentId: opp, result, method, duration, scheduledRounds: 3 });
const oliveira: MmaFighter = {
  id: 'O1', name: 'Charles Oliveira',
  record: { wins: 35, losses: 10, draws: 0, tkos: 10, subs: 21, decs: 4, tkoLosses: 4, subLosses: 5, decLosses: 1 },
  history: [fight(150, 'W', 'sub', 1.6), fight(400, 'L', 'dec', 5), fight(600, 'W', 'ko', 0.7), fight(800, 'W', 'sub', 2.3), fight(1000, 'W', 'sub', 1.2), fight(1200, 'W', 'dec', 3)],
};
const lopes: MmaFighter = {
  id: 'L1', name: 'Diego Lopes',
  record: { wins: 26, losses: 7, draws: 0, tkos: 9, subs: 12, decs: 5, tkoLosses: 1, subLosses: 2, decLosses: 4 },
  history: [fight(120, 'W', 'ko', 0.9), fight(300, 'W', 'dec', 3), fight(500, 'W', 'ko', 2.6), fight(650, 'W', 'dec', 3), fight(800, 'L', 'dec', 3)],
};
assert.ok(formScore(lopes.history) > formScore(oliveira.history));
const win = fightWinProb(oliveira, lopes, fair);
assert.ok(Math.abs(win.p - fair) <= 0.06 && win.p < fair, `form nudges toward the hotter fighter: ${fair} -> ${win.p}`);
const shares = methodShares(oliveira, lopes, 5);
assert.ok(Math.abs(shares.ko + shares.sub + shares.dec - 1) < 1e-9);
assert.ok(shares.sub > shares.ko && shares.sub > 0.3, `Oliveira wins mostly by submission: ${JSON.stringify(shares)}`);
assert.ok(pOverRounds(1.5, 0.4, 3) > pOverRounds(2.5, 0.4, 3) && pOverRounds(2.5, 0.4, 3) > 0.4, 'longer lines are harder; past 2.5 includes every decision');
assert.equal(pOverRounds(3, 0.4, 3), 0);

const legs = buildMmaCandidates({
  oddsEventId: odds.id, espnRef: 'ufc:600061401:401936150', commenceTime: odds.commenceTime, scheduledRounds: 5,
  a: oliveira, b: lopes, mlA: odds.ml['Charles Oliveira'], mlB: odds.ml['Diego Lopes'], rounds: odds.rounds, bookTitles: odds.bookTitles,
});
const get = (stat: string, who: string, side = 'Over', line?: number) =>
  legs.find((l) => l.statKey === stat && l.subjectName === who && l.side === side && (line === undefined || l.line === line))!;
const mlO = get('fight_win', 'Charles Oliveira');
const mlL = get('fight_win', 'Diego Lopes');
assert.ok(Math.abs(mlO.modelProb + mlL.modelProb - 1) < 0.001, 'the two moneylines add up');
assert.equal(mlO.pricing, 'book');
assert.equal(mlO.price, -140, 'best price across books');
assert.equal(mlL.streak, 4, 'Lopes rides a 4-fight win streak');
assert.equal(mlO.selection, 'Charles Oliveira ML');
assert.equal(mlO.matchup, 'Oliveira vs Lopes');
const methods = ['win_ko', 'win_sub', 'win_dec'].map((k) => get(k, 'Charles Oliveira')).filter(Boolean);
assert.ok(methods.every((l) => l.pricing === 'model' && l.book === 'Model line'));
assert.ok(Math.abs(methods.reduce((s, l) => s + l.modelProb, 0) - mlO.modelProb) < 0.01, 'methods split the win chance');
const yes = get('distance', 'Fight', 'Over');
const no = get('distance', 'Fight', 'Under');
assert.ok(Math.abs(yes.modelProb + no.modelProb - 1) < 0.01);
assert.equal(no.selection, "Oliveira vs Lopes doesn't go the distance");
const r25 = get('rounds', 'Fight', 'Over', 2.5);
assert.equal(r25.pricing, 'book', 'the book line is book-priced');
assert.ok(get('rounds', 'Fight', 'Over', 4.5) && get('rounds', 'Fight', 'Under', 1.5), 'model rungs at every half round of a 5-rounder');
assert.ok(get('rounds', 'Fight', 'Over', 1.5).modelProb > get('rounds', 'Fight', 'Over', 3.5).modelProb);
assert.ok(legs.every((l) => l.sport === 'mma' && l.espnEventId === 'ufc:600061401:401936150'));
assert.equal(legFromCandidate(mlO).track, undefined, 'no live box-score tracking for fights');
assert.equal(legFromCandidate(no).side, 'Under');

// --- Build: one leg per fight, side filters keep moneylines and methods
const second = buildMmaCandidates({
  oddsEventId: 'ev2', espnRef: 'ufc:600061401:401936151', commenceTime: odds.commenceTime, scheduledRounds: 3,
  a: { ...lopes, id: 'A2', name: 'Alpha Fighter' }, b: { ...oliveira, id: 'B2', name: 'Bravo Fighter' },
  mlA: [{ book: 'draftkings', price: -200, opposingPrice: 170 }], mlB: [{ book: 'draftkings', price: 170, opposingPrice: -200 }], rounds: [],
});
const pool = [...legs, ...second];
assert.ok(!compatible([mlO], yes, { maxPerGame: 3, maxPerPlayer: 2 }), 'no second leg from the same fight');
assert.ok(compatible([mlO], second[0], { maxPerGame: 3, maxPerPlayer: 2 }));
const t = buildCustomTicket('mma', pool, { legs: 4 })!;
assert.ok(t && t.sport === 'mma' && t.legs.length === 2, `two fights, two legs: ${t?.legs.map((l) => l.selection).join(' | ')}`);
const unders = filterPool(pool, { side: 'Under' });
assert.ok(unders.some((l) => l.statKey === 'fight_win') && unders.every((l) => l.side === 'Under' || SIDELESS.has(l.statKey)));
assert.equal(sideText('distance', 'Under'), 'No');
assert.equal(sideText('fight_win', 'Over'), '');
assert.ok(ladderFor(pool, 'oliveira', 'rounds').length >= 6, 'a fighter name finds the fight\'s rounds ladder');
assert.ok(ladderFor(pool, 'Charles Oliveira', 'fight_win').length === 1);
assert.ok(streakBoard(pool, { minStreak: 2 }, 20).length >= 0);

// --- grading from ESPN's result
const leg = (statKey: string, side: 'Over' | 'Under' = 'Over', line = 0.5, subjectId: string | null = 'O1') => ({ statKey, side, line, subjectId });
const subWin = { completed: true, winnerId: 'O1', method: 'sub' as const, duration: 1.6 };
assert.equal(gradeMmaLeg(leg('fight_win'), subWin)?.result, 'won');
assert.equal(gradeMmaLeg(leg('win_sub'), subWin)?.result, 'won');
assert.equal(gradeMmaLeg(leg('win_ko'), subWin)?.result, 'lost');
assert.equal(gradeMmaLeg(leg('fight_win', 'Over', 0.5, 'L1'), subWin)?.result, 'lost');
assert.equal(gradeMmaLeg(leg('distance', 'Under', 0.5, null), subWin)?.result, 'won');
assert.equal(gradeMmaLeg(leg('rounds', 'Under', 2.5, null), subWin)?.result, 'won');
assert.equal(gradeMmaLeg(leg('rounds', 'Over', 1.5, null), subWin)?.actual, 1.6);
const decision = { completed: true, winnerId: 'L1', method: 'dec' as const, duration: 5 };
assert.equal(gradeMmaLeg(leg('distance', 'Over', 0.5, null), decision)?.result, 'won');
assert.equal(gradeMmaLeg(leg('rounds', 'Over', 4.5, null), decision)?.result, 'won');
assert.equal(gradeMmaLeg(leg('fight_win'), { completed: true, method: 'draw', duration: 5 })?.result, 'void');
assert.equal(gradeMmaLeg(leg('win_dec'), { completed: true, method: 'draw', duration: 5 })?.result, 'lost');
assert.equal(gradeMmaLeg(leg('rounds', 'Over', 1.5, null), { completed: true, method: 'other', duration: 0.5 })?.result, 'void', 'no contest');
assert.equal(gradeMmaLeg(leg('fight_win'), { completed: false, method: 'other', duration: 0 }), undefined);

console.log(
  `MMA tests passed. ${legs.length} legs for one 5-rounder; Oliveira ML ${(mlO.modelProb * 100).toFixed(1)}% (fair ${(fair * 100).toFixed(1)}%), by sub ${(get('win_sub', 'Charles Oliveira').modelProb * 100).toFixed(0)}%, distance ${(yes.modelProb * 100).toFixed(0)}%, o2.5 rounds ${(r25.modelProb * 100).toFixed(0)}% at ${r25.price}`,
);

// --- built tickets are drafts until the member taps Track
{
  const built = buildCustomTicket('mma', pool, { legs: 2 })!;
  const draft = ticketFromEngine(built, 'tid');
  assert.equal(draft.tracked, false);
  assert.equal(draft.canTrack, true);
  assert.equal(draft.canPost, true, 'posting is still allowed (it also tracks)');
  const kept = ticketFromEngine(built, 'tid', true);
  assert.ok(kept.tracked && !kept.canTrack);
  assert.ok(!ticketFromEngine(built).canTrack, 'no id, nothing to track');
  const row = { id: 'r', source: 'tailored', tier: built.tier, ticket_no: 1, american_odds: 100, decimal_odds: 2, model_prob: 0.5, edge: 0, status: 'pending', summary: null };
  assert.equal(ticketFromRow({ ...row, tracked: false }).tracked, false);
  assert.equal(ticketFromRow({ ...row, tracked: true }).tracked, true);
  assert.equal(ticketFromRow({ ...row, source: 'official' }).tracked, false);
  console.log('Draft / track flags passed.');
}
