// Model upgrades: market anchoring, NFL weather, matchup ratings, skewed stats, official pools and exposure.
import assert from 'node:assert/strict';
import { calibrate, MODEL_TRUST, noVig } from '../lib/engine/calibrate';
import { durationMs, nflGameWeather, summarizeGrid, weatherImpact } from '../lib/data/weather';
import { modelProbability, ratingPoints, SKEW_SHIFT, volumeModel } from '../lib/engine/features';
import { curveKind, devigPower, fitMarketCurve, marketProb, nflMarginOver, nflMarginSplit, normalInv } from '../lib/engine/market';
import { addExposure, buildAllTickets, lineKey, newExposure, officialPool, reuseRank } from '../lib/engine/tiers';
import type { CandidateLeg, MarketLine, MatchupRatings } from '../lib/engine/types';

// --- market anchoring: the books' no-vig chance plus a share of the model's disagreement
assert.equal(calibrate(0.95, 0.8, 0.2), 0.8 + 0.2 * 0.15);
assert.ok(Math.abs(noVig(0.833, 'alt') - 0.786) < 0.002, 'a -500 alt line is ~78.6% without the hold');
assert.ok(MODEL_TRUST.nba.player > MODEL_TRUST.nfl.player && MODEL_TRUST.nfl.team < 0.3);

// --- NFL weather: wind is what matters; cold alone does nothing
const calm = { wind: 6, gust: 12, temp: 20, precip: 0, snow: 0 };
assert.equal(weatherImpact(calm), undefined, 'calm and cold: no change');
const w20 = weatherImpact({ ...calm, wind: 20, gust: 30 })!;
assert.ok(Math.abs(w20.total - -4) < 1e-9 && Math.abs(w20.pass - 0.97) < 1e-9, `20 mph: ${w20.total} pts, pass x${w20.pass}`);
const w30 = weatherImpact({ ...calm, wind: 34, gust: 45 })!;
assert.ok(Math.abs(w30.total - -8) < 1e-9 && w30.pass < 0.8 && w30.pass >= 0.7, `30+ mph capped: ${w30.total}, x${w30.pass}`);
assert.ok(w30.catches > w30.pass, 'catches drop less than yards');
const rain = weatherImpact({ ...calm, precip: 0.3 })!;
assert.equal(rain.total, -3);
assert.equal(rain.pass, 0.92);
const snow = weatherImpact({ ...calm, snow: 1.2, precip: 0.4 })!;
assert.ok(snow.pass === 0.89 && snow.rush === 1.08 && snow.total === -1, 'snow moves passing into rushing');

// NWS forecast grids: overlapping intervals, units
assert.equal(durationMs('PT1H'), 3600e3);
assert.equal(durationMs('P1DT6H'), 30 * 3600e3);
const kickoff = '2026-12-14T18:00:00Z';
const grid = {
  properties: {
    windSpeed: { values: [{ validTime: '2026-12-14T16:00:00+00:00/PT3H', value: 32 }, { validTime: '2026-12-14T19:00:00+00:00/PT4H', value: 40 }] },
    windGust: { values: [{ validTime: '2026-12-14T18:00:00+00:00/PT2H', value: 56 }] },
    temperature: { values: [{ validTime: '2026-12-14T18:00:00+00:00/PT1H', value: -5 }, { validTime: '2026-12-14T19:00:00+00:00/PT3H', value: -7 }] },
    quantitativePrecipitation: { values: [{ validTime: '2026-12-14T18:00:00+00:00/PT6H', value: 12 }] },
    snowfallAmount: { values: [{ validTime: '2026-12-14T12:00:00+00:00/PT6H', value: 0 }] },
  },
};
const g = summarizeGrid(grid, kickoff)!;
assert.ok(g.wind > 22 && g.wind < 25, `wind mph ${g.wind}`); // 32 km/h for 1h, 40 km/h for 2.5h of the 3.5h window
assert.equal(g.gust, 34.8);
assert.equal(g.temp, 19.4);
assert.equal(g.precip, 0.28); // 12 mm over 6h, 3.5h of it in the game
assert.equal(summarizeGrid({ properties: {} }, kickoff), undefined);
(async () => {
  assert.equal(await nflGameWeather('DET', kickoff), undefined, 'domes skip the forecast');
  assert.equal(await nflGameWeather('GB', kickoff, { name: 'Tottenham Hotspur Stadium' }), undefined, 'neutral sites skip it');
})();

// --- matchup ratings: attack x defense vs the league, home edge, back-to-backs
const r: MatchupRatings = { league: 3.1, home: { for: 3.4, against: 2.8 }, away: { for: 2.9, against: 3.3 } };
const home = ratingPoints(r, 'nhl', 'home');
assert.ok(Math.abs(home - 3.1 * (3.4 / 3.1) * (3.3 / 3.1) * 1.04) < 1e-9);
const tired = ratingPoints({ ...r, home: { ...r.home, rest: 0 } }, 'nhl', 'home');
const vsTired = ratingPoints({ ...r, home: { ...r.home, rest: 0 } }, 'nhl', 'away');
assert.ok(tired < home && vsTired > ratingPoints(r, 'nhl', 'away'), 'second night: score less, allow more');

// --- right-skewed stats: a line at the average is no longer a coin flip
const proj = { mean: 50, sd: 32, recentAvg: 50, seasonAvg: 50, allAvg: 50, oppAdj: 0, restAdj: 0, notes: [] };
const atMean = modelProbability(Array(20).fill(50), 49.5, 'Over', 'reception_yds', proj, 'nfl', 0, 0);
assert.ok(atMean.distProb < 0.47, `over 49.5 on a 50-yard average: ${atMean.distProb.toFixed(3)}`);
assert.equal(SKEW_SHIFT.pass_yds(231), 4);

// --- official pools: hockey picks only use goal totals, points and shots
const leg = (over: Partial<CandidateLeg>): CandidateLeg =>
  ({
    id: Math.random().toString(36), sport: 'nhl', oddsEventId: 'e1', commenceTime: new Date(Date.now() + 3600e3).toISOString(), matchup: 'A @ B',
    homeTeam: { espnId: '1', name: 'B', abbr: 'B' }, awayTeam: { espnId: '2', name: 'A', abbr: 'A' }, marketKey: 'm', marketLabel: 'm', selection: 's',
    lineType: 'alt', pricing: 'book', subjectType: 'player', subjectName: 'P', statKey: 'points', side: 'Over', line: 0.5, price: -200, book: 'dk',
    impliedProb: 0.667, modelProb: 0.7, edge: 0.03, ev: 0.05, projection: 1, stdev: 1, sample: 30, hitL5: { hits: 4, games: 5 },
    hitL10: { hits: 8, games: 10 }, hitSeason: { hits: 20, games: 30 }, h2h: { hits: 0, games: 0 }, streak: 3, oppositeStreak: 0, confidence: 1,
    riskClass: 'core', hiddenHitRate: false, reasons: ['r'], flags: [], ...over,
  }) as CandidateLeg;
const nhl = officialPool([leg({ statKey: 'assists' }), leg({ statKey: 'saves' }), leg({ statKey: 'points' }), leg({ statKey: 'shots_on_goal' }), leg({ statKey: 'team_points', subjectType: 'team' })]);
assert.deepEqual(nhl.map((l) => l.statKey).sort(), ['points', 'shots_on_goal', 'team_points']);
assert.equal(officialPool([leg({ sport: 'nba', statKey: 'blocks' })]).length, 1, 'NBA keeps every prop');

// --- exposure: lines already used elsewhere today (Mix passes the sport tickets') are avoided
const pool: CandidateLeg[] = [];
for (let gm = 0; gm < 8; gm++) {
  for (let p = 0; p < 6; p++) {
    for (const [line, price, prob] of [
      [9.5, -400, 0.82],
      [13.5, -180, 0.68],
      [17.5, 110, 0.5],
    ] as const) {
      pool.push(
        leg({
          sport: 'nba', oddsEventId: `g${gm}`, subjectName: `Player ${gm}-${p}`, statKey: 'points', line, price, modelProb: prob,
          impliedProb: price < 0 ? -price / (-price + 100) : 100 / (price + 100), edge: 0.01, streak: p % 3 === 0 ? 8 : 1,
          hitL10: { hits: p % 3 === 0 ? 9 : 6, games: 10 }, selection: `Player ${gm}-${p} Over ${line}`, id: `g${gm}|${p}|${line}`,
        }),
      );
    }
  }
}
const sportTickets = buildAllTickets('nba', pool);
const used = newExposure();
addExposure(used, sportTickets.flatMap((t) => t.legs));
const mix = buildAllTickets('mix', pool, used);
const sportLines = new Set(sportTickets.flatMap((t) => t.legs.map(lineKey)));
const reusedLines = mix.flatMap((t) => t.legs).filter((l) => sportLines.has(lineKey(l)));
console.log(
  `sport tickets ${sportTickets.length} (${sportLines.size} lines), mix ${mix.length}: ${mix.map((t) => `${t.tier}${t.style ? '/' + t.style : ''} ${t.legs.length}L`).join(' ')}; exact repeats ${reusedLines.length}`,
);
assert.ok(reusedLines.length <= 2, `Mix reused ${reusedLines.length} exact lines from the sport tickets`);
for (const t of mix) {
  const subjects = t.legs.map((l) => l.subjectName);
  assert.equal(new Set(subjects).size, subjects.length, 'one line per player on a ticket');
}

// A reused player goes on a different stat before an adjusted line of the same stat (rungs move together).
const e = newExposure();
const pts = leg({ sport: 'nba', subjectName: 'Jalen Brunson', statKey: 'points', line: 24.5 });
addExposure(e, [pts]);
assert.equal(reuseRank(leg({ sport: 'nba', subjectName: 'Someone Else' }), e), 0);
assert.equal(reuseRank(leg({ sport: 'nba', subjectName: 'Jalen Brunson', statKey: 'assists', line: 5.5 }), e), 1);
assert.equal(reuseRank(leg({ sport: 'nba', subjectName: 'Jalen Brunson', statKey: 'threes', line: 2.5 }), e), 2, 'threes move with points');
assert.equal(reuseRank(leg({ sport: 'nba', subjectName: 'Jalen Brunson', statKey: 'points', line: 20.5 }), e), 2);
assert.equal(reuseRank(leg({ sport: 'nba', subjectName: 'Jalen Brunson', statKey: 'points', line: 24.5 }), e), 3);

console.log('Model tests passed.');

// --- market curve: every book's two-way prices -> a fair chance for every rung
{
  assert.ok(Math.abs(normalInv(0.975) - 1.96) < 0.001);
  const fairFav = devigPower(-500, 350);
  assert.ok(fairFav > 0.8 && fairFav < 0.83, `power de-vig keeps more on the favourite: ${fairFav.toFixed(3)}`);
  // Two books agree the median is ~24.5 with sd ~7; one alt rung is priced generously.
  const ladder = [
    { subjectType: 'player', subjectName: 'X', statKey: 'points', side: 'Over', point: 24.5, marketKey: 'player_points', prices: [{ book: 'dk', price: -110, opposingPrice: -110 }, { book: 'fd', price: -115, opposingPrice: -105 }] },
    { subjectType: 'player', subjectName: 'X', statKey: 'points', side: 'Over', point: 19.5, marketKey: 'player_points_alternate', prices: [{ book: 'dk', price: -320, opposingPrice: 240 }] },
    { subjectType: 'player', subjectName: 'X', statKey: 'points', side: 'Over', point: 29.5, marketKey: 'player_points_alternate', prices: [{ book: 'fd', price: 250 }] },
  ] as unknown as MarketLine[];
  const curve = fitMarketCurve(ladder, 7, false)!;
  assert.ok(Math.abs(curve.center - 24.6) < 0.6, `centre ${curve.center.toFixed(2)}`);
  assert.equal(curve.books, 2);
  const p295 = marketProb(curve, 29.5, 'Over');
  assert.ok(p295 > 0.2 && p295 < 0.3, `P(over 29.5) ${p295.toFixed(3)}`);
  assert.ok(Math.abs(marketProb(curve, 24.5, 'Over') + marketProb(curve, 24.5, 'Under') - 1) < 1e-9);
  // Poisson stats get a rate instead.
  const counts = fitMarketCurve(
    [{ subjectType: 'player', subjectName: 'Y', statKey: 'blocks', side: 'Over', point: 1.5, marketKey: 'player_blocks', prices: [{ book: 'dk', price: 150, opposingPrice: -190 }] }] as unknown as MarketLine[],
    1,
    true,
  )!;
  assert.equal(counts.kind, 'poisson');
  assert.ok(Math.abs(marketProb(counts, 1.5, 'Over') - devigPower(150, -190)) < 0.01, 'the rate reproduces the quote');
}

// --- opportunity x rate: a player whose minutes just jumped projects higher than his averages
{
  const hist = Array.from({ length: 30 }, (_, i) => ({
    eventId: String(i), date: new Date(Date.now() - (i + 1) * 2 * 86400e3).toISOString(), season: 2027, opponentId: 'o', opponentName: 'O', home: i % 2 === 0,
    value: i < 5 ? 0.6 * 34 : 0.6 * 22, volume: i < 5 ? 34 : 22,
  }));
  const v = volumeModel(hist, 'nba', 'points', 2027)!;
  const avg = hist.slice(0, 10).reduce((s, h) => s + h.value, 0) / 10;
  assert.ok(Math.abs(v.rate - 0.6) < 0.01, `rate ${v.rate}`);
  assert.ok(v.units > 29 && v.mean > avg, `minutes ${v.units.toFixed(1)} -> ${v.mean.toFixed(1)} vs last-10 avg ${avg.toFixed(1)}`);
  // NFL yards per target is shrunk hard toward the league.
  const wr = Array.from({ length: 12 }, (_, i) => ({ eventId: String(i), date: new Date(Date.now() - (i + 1) * 7 * 86400e3).toISOString(), season: 2026, opponentId: 'o', opponentName: 'O', home: true, value: 14 * 6, volume: 6 }));
  const y = volumeModel(wr, 'nfl', 'reception_yds', 2026)!;
  assert.ok(y.rate < 12 && y.rate > 9, `14 yds/target shrinks toward 7.6: ${y.rate.toFixed(2)}`);
}
// NFL key numbers: the half point around 3 is worth far more than a smooth curve says.
{
  const on3 = nflMarginSplit(3, 0).push + nflMarginSplit(-3, 0).push;
  assert.ok(on3 > 0.13 && on3 < 0.17, `~15% of even games land on 3: ${on3.toFixed(3)}`);
  const step3 = nflMarginOver(2.5, 3) - nflMarginOver(3.5, 3);
  const step5 = nflMarginOver(4.5, 3) - nflMarginOver(5.5, 3);
  assert.ok(step3 > 3 * step5, `P(margin = 3) ${step3.toFixed(3)} vs P(= 5) ${step5.toFixed(3)}`);
  // A -3 favourite priced at evens on both sides is centred on 3; moving to -2.5 is worth far more than -4.5 -> -5.5.
  const spread = [{ subjectType: 'team', subjectName: 'A', statKey: 'margin', side: 'Over', point: 3, marketKey: 'spreads', prices: [{ book: 'dk', price: -110, opposingPrice: -110 }] }] as unknown as MarketLine[];
  const sc = fitMarketCurve(spread, 13, false, 'nfl_margin')!;
  assert.ok(Math.abs(sc.center - 3) < 0.6, `centre ${sc.center.toFixed(2)}`);
  assert.ok(marketProb(sc, 2.5, 'Over') - 0.5 > 0.035, 'buying the hook off 3 is worth ~4 points of win chance');
  assert.equal(curveKind('nfl', 'margin', false), 'nfl_margin');
  assert.equal(curveKind('nfl', 'reception_yds', false), 'lognormal');
  assert.equal(curveKind('nba', 'points', false), 'normal');
  // Lognormal yardage: same median, fatter right tail than a normal curve.
  const yds = [{ subjectType: 'player', subjectName: 'W', statKey: 'reception_yds', side: 'Over', point: 54.5, marketKey: 'player_reception_yds', prices: [{ book: 'dk', price: -112, opposingPrice: -112 }] }] as unknown as MarketLine[];
  const ln = fitMarketCurve(yds, 30, false, 'lognormal')!;
  const nm = fitMarketCurve(yds, 30, false, 'normal')!;
  assert.equal(ln.kind, 'lognormal');
  assert.ok(Math.abs(marketProb(ln, 54.5, 'Over') - 0.5) < 0.02 && marketProb(ln, 99.5, 'Over') > marketProb(nm, 99.5, 'Over'), 'far overs more likely on a lognormal');
  assert.ok(marketProb(ln, 99.5, 'Under') < marketProb(nm, 99.5, 'Under'), 'far alt unders less safe than a normal curve says');
}
console.log('Market and volume tests passed.');
