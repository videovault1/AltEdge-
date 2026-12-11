// Engine sanity tests on a synthetic slate. Run: npm run test:engine
import assert from 'node:assert/strict';
import { americanToDecimal, decimalToAmerican, devig, impliedProb, normalCdf, probOverPoisson } from '../lib/engine/math';
import { countHits, currentStreak } from '../lib/engine/features';
import { buildCandidates, subjectKey, estimateMainLine } from '../lib/engine/candidates';
import { buildAllTickets, buildCustomTicket, compatible, exposureKey, isSameGame, ladderFor, lineKey, streakBoard, tierConfigForSlate, TIERS, TIER_ORDER } from '../lib/engine/tiers';
import type { CandidateLeg, GameLogEntry, MarketLine, SubjectContext, TeamRef } from '../lib/engine/types';

// ---------- math ----------
assert.equal(americanToDecimal(-110).toFixed(4), '1.9091');
assert.equal(americanToDecimal(250), 3.5);
assert.equal(decimalToAmerican(3.5), 250);
assert.equal(decimalToAmerican(1.5), -200);
assert.ok(Math.abs(impliedProb(-110) - 0.5238) < 1e-3);
assert.ok(Math.abs(devig(-110, -110) - 0.5) < 1e-9);
assert.ok(Math.abs(normalCdf(0) - 0.5) < 1e-7);
assert.ok(Math.abs(normalCdf(1.96) - 0.975) < 1e-3);
// P(Poisson(2) > 2.5) = 1 - P(X<=2) = 1 - e^-2(1+2+2) = 0.3233
assert.ok(Math.abs(probOverPoisson(2.5, 2) - 0.3233) < 1e-3);

// ---------- features ----------
const series = [120, 118, 125, 101, 130];
assert.deepEqual(countHits(series, 115.5, 'Over'), { hits: 4, games: 5 });
assert.equal(currentStreak(series, 115.5, 'Over'), 3);
assert.equal(currentStreak(series, 115.5, 'Under'), 0);

// ---------- synthetic slate ----------
let seed = 42;
const rand = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
const gauss = () => {
  const u = Math.max(rand(), 1e-9);
  const v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
};

const TEAMS: TeamRef[] = Array.from({ length: 16 }, (_, i) => ({
  espnId: String(i + 1),
  name: `City${i} Team${i}`,
  abbr: `T${i}`,
}));

function makeHistory(mu: number, sd: number, n: number, oppId: string, trend = 0): GameLogEntry[] {
  return Array.from({ length: n }, (_, i) => ({
    eventId: `e${mu}-${sd}-${i}-${oppId}-${rand()}`,
    date: new Date(Date.UTC(2026, 11, 5) - i * 2 * 864e5).toISOString(),
    season: i < 25 ? 2027 : 2026,
    opponentId: i % 9 === 0 ? oppId : String(((i * 7) % 16) + 1),
    opponentName: 'Opp',
    home: i % 2 === 0,
    value: Math.max(0, Math.round(mu + (i < 10 ? trend : 0) + sd * gauss())),
    minutes: 30 + 4 * gauss(),
  }));
}

/** Book prices from the book's own (slightly wrong) mean, with ~4.5% hold. */
function price(prob: number): number {
  const p = Math.min(0.97, Math.max(0.03, prob * 1.045));
  return decimalToAmerican(1 / p);
}

const future = new Date(Date.now() + 6 * 3600e3).toISOString();
const allLegs: CandidateLeg[] = [];

for (let g = 0; g < 8; g++) {
  const home = TEAMS[g * 2];
  const away = TEAMS[g * 2 + 1];
  const lines: MarketLine[] = [];
  const contexts = new Map<string, SubjectContext>();
  const ids = new Map<string, string>();

  for (const [team, opp, isHome] of [
    [home, away, true],
    [away, home, false],
  ] as const) {
    const trueMu = 108 + rand() * 14;
    const bookMu = trueMu + gauss() * 2;
    const hist = makeHistory(trueMu, 11, 60, opp.espnId, g % 3 === 0 ? 5 : 0);
    contexts.set(subjectKey('team', team.name, 'team_points'), {
      history: hist,
      team,
      opponent: opp,
      isHome,
      currentSeason: 2027,
      oppDefense: { allowedAvg: 112 + gauss() * 3, leagueAvg: 114, games: 15 },
      restDays: g === 2 ? 0 : 1,
    });
    ids.set(subjectKey('team', team.name, 'team_points'), team.espnId);
    for (let k = -12; k <= 12; k += 3) {
      const point = Math.round(bookMu) + k + 0.5;
      const pOver = 1 - normalCdf((point - bookMu) / 11);
      const over = price(pOver);
      const under = price(1 - pOver);
      lines.push({ marketKey: 'alternate_team_totals', subjectType: 'team', subjectName: team.name, statKey: 'team_points', side: 'Over', point, prices: [{ book: 'dk', price: over, opposingPrice: under }] });
      lines.push({ marketKey: 'alternate_team_totals', subjectType: 'team', subjectName: team.name, statKey: 'team_points', side: 'Under', point, prices: [{ book: 'dk', price: under, opposingPrice: over }] });
    }

    // Spreads / moneyline modelled as the team's margin.
    const marginHist = makeHistory(trueMu - 112, 12, 60, opp.espnId);
    const mKey = subjectKey('team', team.name, 'margin');
    contexts.set(mKey, { history: marginHist, team, opponent: opp, isHome, currentSeason: 2027, oppNet: gauss() * 3 });
    ids.set(mKey, team.espnId);
    for (const pt of [-7.5, -4.5, -1.5, 1.5, 4.5, 7.5]) {
      const pCover = 1 - normalCdf((-pt - (trueMu - 112)) / 12);
      lines.push({ marketKey: pt === -4.5 || pt === 4.5 ? 'spreads' : 'alternate_spreads', subjectType: 'team', subjectName: team.name, statKey: 'margin', side: 'Over', point: -pt, prices: [{ book: 'dk', price: price(pCover), opposingPrice: price(1 - pCover) }] });
    }

    // Three players per team, Over-only milestone ladders.
    for (let p = 0; p < 3; p++) {
      const name = `Player ${team.abbr}-${p}`;
      for (const [stat, mu, sd] of [
        ['points', 14 + rand() * 14, 6],
        ['rebounds', 4 + rand() * 7, 2.8],
        ['threes', 1 + rand() * 2.5, 1.3],
      ] as const) {
        const hist = makeHistory(mu, sd, 70, opp.espnId);
        const key = subjectKey('player', name, stat);
        contexts.set(key, {
          history: hist,
          team,
          opponent: opp,
          isHome,
          currentSeason: 2027,
          oppDefense: { allowedAvg: 114 + gauss() * 3, leagueAvg: 114, games: 15 },
        });
        ids.set(key, `${team.espnId}${p}`);
        const bookMu2 = mu * (1 + gauss() * 0.04);
        for (let k = -3; k <= 4; k++) {
          const point = Math.max(0.5, Math.round(bookMu2 + k * sd * 0.6) - 0.5);
          const pOver = 1 - normalCdf((point - bookMu2) / sd);
          lines.push({ marketKey: `player_${stat}_alternate`, subjectType: 'player', subjectName: name, statKey: stat, side: 'Over', point, prices: [{ book: 'fd', price: price(pOver) }] });
        }
      }
    }
  }

  const legs = buildCandidates({
    sport: 'nba',
    oddsEventId: `ev${g}`,
    espnEventId: `espn${g}`,
    commenceTime: future,
    homeTeam: home,
    awayTeam: away,
    lines,
    contexts,
    subjectIds: ids,
  });
  allLegs.push(...legs);
}

assert.ok(allLegs.length > 300, `expected many candidates, got ${allLegs.length}`);
for (const l of allLegs) {
  assert.ok(l.modelProb > 0 && l.modelProb < 1, 'prob in range');
  assert.ok(Number.isFinite(l.edge) && Number.isFinite(l.ev), 'finite edge');
  assert.ok(l.reasons.length >= 2, 'has reasons');
}

const tickets = buildAllTickets('nba', allLegs);

// Spread across the day: on a full slate no player/team/game total is on two tickets, and no line repeats.
const seen = new Map<string, number>();
const lines = new Map<string, number>();
for (const t of tickets) {
  for (const k of new Set(t.legs.map(exposureKey))) seen.set(k, (seen.get(k) ?? 0) + 1);
  for (const l of t.legs) lines.set(lineKey(l), (lines.get(lineKey(l)) ?? 0) + 1);
}
const repeats = [...seen].filter(([, v]) => v > 1);
assert.equal(repeats.length, 0, `repeated subjects: ${repeats.map(([k, v]) => `${k} x${v}`).join(', ')}`);
assert.ok([...lines.values()].every((v) => v === 1), 'no line on two tickets');
console.log(`subjects used: ${seen.size}, repeated: ${repeats.length}`);
// Risky / Very Risky: ticket 1 = best chances (full payout), ticket 2 = hot streaks (or best chances when streaks run out).
for (const tier of ['risky', 'very_risky'] as const) {
  const ts = tickets.filter((t) => t.tier === tier);
  assert.equal(ts[0]?.style, 'best', `${tier} #1 is best chances`);
  if (ts[1]) {
    assert.ok(ts[1].style === 'streak' || ts[1].style === 'best', `${tier} #2 style`);
    if (ts[1].style === 'streak') assert.ok(ts[1].legs.every((l) => l.streak >= 6), `${tier} streak legs`);
  }
  console.log(`${tier}: ${ts.map((t) => `${t.style} ${t.legs.length}L ${t.americanOdds > 0 ? '+' : ''}${t.americanOdds} (${(t.modelProb * 100).toFixed(1)}%)`).join(' | ')}`);
}
console.log(`candidates: ${allLegs.length}, +edge: ${allLegs.filter((l) => l.edge > 0).length}, hidden-hit-rate: ${allLegs.filter((l) => l.hiddenHitRate).length}`);
for (const tier of TIER_ORDER) {
  const ts = tickets.filter((t) => t.tier === tier);
  const cfg = TIERS[tier];
  assert.ok(ts.length >= 1 && ts.length <= 2, `${tier}: 1-2 tickets, got ${ts.length}`);
  for (const t of ts) {
    assert.ok(t.legs.length >= cfg.minLegs && t.legs.length <= cfg.maxLegs, `${tier} legs ${t.legs.length}`);
    assert.ok(t.legs.every((l) => l.edge <= 0.2), `${tier} only credible edges`);
    // every leg must be compatible with the rest
    t.legs.forEach((leg, i) => {
      const others = t.legs.filter((_, j) => j !== i);
      assert.ok(compatible(others, leg, cfg), `${tier} leg compatibility`);
    });
    console.log(
      `${cfg.label.padEnd(10)} #${t.ticketNo}: ${String(t.legs.length).padStart(2)} legs  ${String(t.americanOdds > 0 ? '+' + t.americanOdds : t.americanOdds).padStart(8)}  model ${(t.modelProb * 100).toFixed(1)}%  implied ${(t.impliedProb * 100).toFixed(1)}%  EV ${(t.ev * 100).toFixed(0)}%`,
    );
  }
  if (ts.length === 2) {
    const a = new Set(ts[0].legs.map((l) => l.id));
    const shared = ts[1].legs.filter((l) => a.has(l.id)).length;
    assert.ok(shared <= Math.floor(ts[0].legs.length / 2) + 1, `${tier} tickets should differ`);
  }
}

// One-game slate (NFL Monday): every tier falls back to same-game parlays instead of going empty.
const oneGame = allLegs.filter((l) => l.oddsEventId === allLegs[0].oddsEventId);
const sgpTickets = buildAllTickets('nba', oneGame);
const sgpTiers = new Set(sgpTickets.map((t) => t.tier));
assert.ok(sgpTiers.has('super_safe') && sgpTiers.has('safe') && sgpTiers.has('risky'), `one-game slate tiers: ${[...sgpTiers].join(',')}`);
for (const t of sgpTickets) {
  const cfg = tierConfigForSlate(t.tier, oneGame);
  assert.ok(t.legs.length >= cfg.minLegs, `${t.tier} SGP legs`);
  assert.ok(new Set(t.legs.map((l) => l.oddsEventId)).size === 1, 'SGP stays in one game');
  t.legs.forEach((leg, i) => assert.ok(compatible(t.legs.filter((_, j) => j !== i), leg, cfg), `${t.tier} SGP compatibility`));
  if (t.legs.length > 1) assert.ok(isSameGame(t.legs), 'flagged as same-game');
}
console.log(`one-game slate: ${sgpTickets.map((t) => `${TIERS[t.tier].label} ${t.legs.length}L ${t.americanOdds > 0 ? '+' : ''}${t.americanOdds}`).join(' | ')}`);

// Same-game conflicting totals are rejected
const teamOver = allLegs.find((l) => l.subjectType === 'team' && l.side === 'Over')!;
const sameGameUnder = allLegs.find((l) => l.subjectType === 'team' && l.side === 'Under' && l.oddsEventId === teamOver.oddsEventId && l.subjectName !== teamOver.subjectName)!;
assert.equal(compatible([teamOver], sameGameUnder, { maxPerGame: 3, maxPerPlayer: 2 }), false);

// Custom ticket
const custom = buildCustomTicket('nba', allLegs, { legs: 4, statKeys: ['rebounds'], minLegProb: 0.6 });
assert.ok(custom && custom.legs.length === 4 && custom.legs.every((l) => l.statKey === 'rebounds'));
console.log(`custom rebounds ticket: ${custom!.legs.map((l) => `${l.subjectName} o${l.line}`).join(', ')}`);

// Main line estimate picks the coin-flip point
const ml = estimateMainLine([
  { marketKey: 'x', subjectType: 'team', subjectName: 'A', statKey: 'team_points', side: 'Over', point: 110.5, prices: [{ book: 'b', price: -250, opposingPrice: 190 }] },
  { marketKey: 'x', subjectType: 'team', subjectName: 'A', statKey: 'team_points', side: 'Over', point: 115.5, prices: [{ book: 'b', price: -112, opposingPrice: -108 }] },
  { marketKey: 'x', subjectType: 'team', subjectName: 'A', statKey: 'team_points', side: 'Over', point: 120.5, prices: [{ book: 'b', price: 180, opposingPrice: -230 }] },
]);
assert.equal(ml, 115.5);

// Custom: streak-focused alt lines with plus-money legs allowed
const streaky = buildCustomTicket('nba', allLegs, { legs: 5, minStreak: 3, lineTypes: ['alt'], sort: 'payout' });
assert.ok(streaky && streaky.legs.every((l) => l.streak >= 3 && l.lineType === 'alt'));
console.log(`streak/payout ticket: ${streaky!.americanOdds > 0 ? '+' : ''}${streaky!.americanOdds} — ${streaky!.legs.map((l) => l.selection).join(' | ')}`);

const spreadTicket = buildCustomTicket('nba', allLegs, { legs: 3, statKeys: ['margin'] });
assert.ok(spreadTicket && new Set(spreadTicket.legs.map((l) => l.oddsEventId)).size === spreadTicket.legs.length, 'one side per game');
console.log(`spread ticket: ${spreadTicket!.legs.map((l) => l.selection).join(' | ')}`);

const board = streakBoard(allLegs, { subjectTypes: ['player'] }, 5);
assert.ok(board.length > 0);
for (const b of board) {
  assert.ok(americanToDecimal(b.best.price) >= americanToDecimal(b.safest.price));
  console.log(`streak: ${b.best.selection} (${b.best.price}) streak ${b.best.streak} | safest ${b.safest.selection} | main ${b.main?.line ?? '-'}`);
}
// Sort modes: longest streak first, biggest payout first, and a stricter minimum only shrinks the board.
const byStreak = streakBoard(allLegs, {}, 50, 'streak');
assert.ok(byStreak.every((b, i) => i === 0 || b.streak <= byStreak[i - 1].streak), 'longest streak first');
assert.ok(byStreak.every((b) => b.streak >= 3 && b.streak === Math.max(b.best.streak, b.safest.streak, b.streak)), 'streak is the live max');
const byPay = streakBoard(allLegs, {}, 50, 'payout');
assert.ok(byPay.every((b, i) => i === 0 || americanToDecimal(b.best.price) <= americanToDecimal(byPay[i - 1].best.price)), 'payout first');
const long = streakBoard(allLegs, { minStreak: 7 }, 200, 'streak');
assert.ok(long.length <= streakBoard(allLegs, {}, 200).length && long.every((b) => b.streak >= 7), 'min streak filter');
const lad = ladderFor(allLegs, board[0].subject, board[0].statKey);
assert.ok(lad.length >= 2 && lad.every((l, i) => i === 0 || l.side !== lad[i - 1].side || l.line >= lad[i - 1].line));

console.log('\nSample reasoning:');
const sample = tickets.find((t) => t.tier === 'safe')!.legs[0];
console.log(`${sample.marketLabel} ${sample.side} ${sample.line} (${sample.price})`);
sample.reasons.forEach((r) => console.log('  - ' + r));
sample.flags.forEach((r) => console.log('  ! ' + r));
console.log('\nAll engine tests passed.');
