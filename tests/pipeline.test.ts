// End-to-end test of the data → context → engine path with ESPN and Odds API responses mocked
// in the shapes those APIs return. Run: npm run test:engine
import assert from 'node:assert/strict';
import { getTeams, matchTeam, normName, statFromRow, getTwoSeasonPlayerGames } from '../lib/data/espn';
import { parseEventOdds, type EventOdds } from '../lib/data/oddsapi';
import { buildEventContexts } from '../lib/pipeline/context';
import { buildCandidates, subjectKey } from '../lib/engine/candidates';
import { trimPool } from '../lib/engine/pool';
import { buildAllTickets, streakBoard } from '../lib/engine/tiers';
import { modelLadder } from '../lib/engine/ladders';
import type { TeamRef } from '../lib/engine/types';

let seed = 7;
const rand = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
const gauss = () => Math.sqrt(-2 * Math.log(Math.max(rand(), 1e-9))) * Math.cos(2 * Math.PI * rand());

const TEAMS = [
  { id: '12', abbreviation: 'LAC', displayName: 'LA Clippers', name: 'Clippers', location: 'LA' },
  { id: '7', abbreviation: 'DEN', displayName: 'Denver Nuggets', name: 'Nuggets', location: 'Denver' },
  { id: '2', abbreviation: 'BOS', displayName: 'Boston Celtics', name: 'Celtics', location: 'Boston' },
  { id: '13', abbreviation: 'LAL', displayName: 'Los Angeles Lakers', name: 'Lakers', location: 'Los Angeles' },
];
const teamById = (id: string) => TEAMS.find((t) => t.id === id)!;

// ---- synthetic schedules (same event ids across both teams' schedules for their meetings) ----
type G = { id: string; date: string; season: number; home: string; away: string; hs: number; as: number };
const games: G[] = [];
let eid = 401900000;
for (const [season, start, n] of [
  [2027, Date.UTC(2026, 9, 22), 22],
  [2026, Date.UTC(2025, 9, 21), 80],
] as const) {
  for (let i = 0; i < n; i++) {
    const date = new Date(start + i * 2 * 864e5).toISOString().replace(/:\d\d\.\d{3}Z$/, 'Z');
    // Clippers and Nuggets each play someone every slot; they meet every 10th slot.
    if (i % 10 === 0) {
      games.push({ id: String(eid++), date, season, home: i % 20 === 0 ? '12' : '7', away: i % 20 === 0 ? '7' : '12', hs: Math.round(114 + 10 * gauss()), as: Math.round(112 + 10 * gauss()) });
    } else {
      games.push({ id: String(eid++), date, season, home: '12', away: i % 2 ? '2' : '13', hs: Math.round(116 + 11 * gauss()), as: Math.round(110 + 11 * gauss()) });
      games.push({ id: String(eid++), date, season, home: i % 3 ? '7' : '2', away: i % 3 ? '13' : '7', hs: Math.round(113 + 11 * gauss()), as: Math.round(113 + 11 * gauss()) });
    }
  }
}

function scheduleFor(teamId: string, season: number) {
  return {
    events: games
      .filter((g) => g.season === season && (g.home === teamId || g.away === teamId))
      .map((g) => ({
        id: g.id,
        date: g.date,
        season: { year: g.season },
        competitions: [
          {
            competitors: [
              { homeAway: 'home', team: { id: g.home, abbreviation: teamById(g.home).abbreviation, displayName: teamById(g.home).displayName }, score: { value: g.hs, displayValue: String(g.hs) } },
              { homeAway: 'away', team: { id: g.away, abbreviation: teamById(g.away).abbreviation, displayName: teamById(g.away).displayName }, score: { value: g.as, displayValue: String(g.as) } },
            ],
            status: { type: { completed: true, state: 'post' } },
          },
        ],
      })),
  };
}

const PLAYERS: Record<string, { name: string; team: string; pts: number; reb: number }> = {
  '3112335': { name: 'Nikola Jokić', team: '7', pts: 29, reb: 12.5 },
  '3936299': { name: 'Jamal Murray', team: '7', pts: 21, reb: 4 },
  '3064290': { name: 'Aaron Gordon', team: '7', pts: 14.5, reb: 6 },
  '6450': { name: 'Kawhi Leonard', team: '12', pts: 25, reb: 6.5 },
  '3992': { name: 'James Harden', team: '12', pts: 20, reb: 5.5 },
};
const NAMES = ['minutes', 'fieldGoalsMade-fieldGoalsAttempted', 'fieldGoalPct', 'threePointFieldGoalsMade-threePointFieldGoalsAttempted', 'threePointPct', 'freeThrowsMade-freeThrowsAttempted', 'freeThrowPct', 'totalRebounds', 'assists', 'blocks', 'steals', 'fouls', 'turnovers', 'points'];

function gamelog(athleteId: string, season: number) {
  const p = PLAYERS[athleteId];
  const teamGames = games.filter((g) => g.season === season && (g.home === p.team || g.away === p.team));
  const events: Record<string, unknown> = {};
  const rows: { eventId: string; stats: string[] }[] = [];
  for (const g of teamGames) {
    const home = g.home === p.team;
    const opp = teamById(home ? g.away : g.home);
    events[g.id] = { id: g.id, gameDate: g.date.replace('Z', ':00.000+00:00'), atVs: home ? 'vs' : '@', opponent: { id: opp.id, displayName: opp.displayName, abbreviation: opp.abbreviation } };
    const pts = Math.max(0, Math.round(p.pts + 6 * gauss()));
    const reb = Math.max(0, Math.round(p.reb + 3 * gauss()));
    const threes = Math.max(0, Math.round(2 + 1.4 * gauss()));
    rows.push({ eventId: g.id, stats: [String(Math.round(33 + 3 * gauss())), '9-18', '50.0', `${threes}-7`, '40.0', '4-5', '80.0', String(reb), '6', '1', '1', '2', '3', String(pts)] });
  }
  return {
    names: NAMES,
    events: { ...events, '999': { id: '999', gameDate: '2026-10-10T00:00:00.000+00:00', atVs: 'vs', opponent: { id: '2', displayName: 'Boston Celtics', abbreviation: 'BOS' } } },
    seasonTypes: [
      { displayName: `${season - 1}-${String(season).slice(2)} Regular Season`, categories: [{ type: 'event', events: rows }] },
      { displayName: `${season - 1}-${String(season).slice(2)} Preseason`, categories: [{ type: 'event', events: [{ eventId: '999', stats: NAMES.map(() => '99') }] }] },
    ],
  };
}

const fetched: string[] = [];
globalThis.fetch = (async (input: string | URL | Request) => {
  const url = String(input);
  fetched.push(url);
  let body: unknown;
  let m: RegExpMatchArray | null;
  if (url.includes('/teams?limit')) body = { sports: [{ leagues: [{ teams: TEAMS.map((team) => ({ team })) }] }] };
  else if ((m = url.match(/teams\/(\d+)\/schedule\?season=(\d+)/))) body = scheduleFor(m[1], Number(m[2]));
  else if ((m = url.match(/teams\/(\d+)\/roster/)))
    body = { athletes: Object.entries(PLAYERS).filter(([, p]) => p.team === m![1]).map(([id, p]) => ({ id, displayName: p.name, position: { abbreviation: 'F' } })) };
  else if ((m = url.match(/athletes\/(\d+)\/gamelog\?season=(\d+)/))) body = gamelog(m[1], Number(m[2]));
  else if (url.includes('/injuries'))
    body = {
      injuries: [
        {
          id: '7',
          displayName: 'Denver Nuggets',
          injuries: [
            { status: 'Out', shortComment: 'Hamstring', athlete: { displayName: 'Aaron Gordon', team: { id: '7' }, links: [{ href: 'https://www.espn.com/nba/player/_/id/3064290/aaron-gordon' }], position: { abbreviation: 'F' } } },
          ],
        },
      ],
    };
  else return new Response('not found', { status: 404 });
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
}) as typeof fetch;

// ---- odds in The Odds API shape ----
const commence = new Date(Date.now() + 8 * 3600e3).toISOString();
const book = (key: string, shift: number) => ({
  key,
  title: key === 'draftkings' ? 'DraftKings' : 'Hard Rock Bet',
  markets: [
    { key: 'h2h', outcomes: [{ name: 'Los Angeles Clippers', price: 130 + shift }, { name: 'Denver Nuggets', price: -150 }] },
    { key: 'spreads', outcomes: [{ name: 'Los Angeles Clippers', point: 3.5, price: -110 }, { name: 'Denver Nuggets', point: -3.5, price: -110 + shift }] },
    {
      key: 'alternate_spreads',
      outcomes: [
        { name: 'Los Angeles Clippers', point: 9.5, price: -360 },
        { name: 'Denver Nuggets', point: -9.5, price: 280 },
        { name: 'Los Angeles Clippers', point: -2.5, price: 165 },
        { name: 'Denver Nuggets', point: 2.5, price: -200 },
      ],
    },
    { key: 'totals', outcomes: [{ name: 'Over', point: 228.5, price: -110 }, { name: 'Under', point: 228.5, price: -110 }] },
    {
      key: 'alternate_totals',
      outcomes: [
        { name: 'Over', point: 228.5, price: -112 },
        { name: 'Under', point: 228.5, price: -108 },
        { name: 'Over', point: 216.5, price: -350 },
        { name: 'Under', point: 216.5, price: 270 },
        { name: 'Over', point: 240.5, price: 260 },
        { name: 'Under', point: 240.5, price: -330 },
      ],
    },
    {
      key: 'team_totals',
      outcomes: [
        { name: 'Over', description: 'Los Angeles Clippers', point: 112.5, price: -115 },
        { name: 'Under', description: 'Los Angeles Clippers', point: 112.5, price: -105 },
        { name: 'Over', description: 'Denver Nuggets', point: 116.5, price: -110 },
        { name: 'Under', description: 'Denver Nuggets', point: 116.5, price: -110 },
      ],
    },
    {
      key: 'alternate_team_totals',
      outcomes: [100.5, 104.5, 108.5, 120.5].flatMap((pt) => [
        { name: 'Over', description: 'Los Angeles Clippers', point: pt, price: pt < 112 ? -400 + (pt - 100) * 25 : 220 },
        { name: 'Under', description: 'Los Angeles Clippers', point: pt, price: pt < 112 ? 300 - (pt - 100) * 18 : -280 },
      ]),
    },
    { key: 'player_points', outcomes: [{ name: 'Over', description: 'Nikola Jokic', point: 28.5, price: -115 }, { name: 'Under', description: 'Nikola Jokic', point: 28.5, price: -105 }] },
    {
      key: 'player_points_alternate',
      outcomes: [
        { name: 'Over', description: 'Nikola Jokic', point: 24.5, price: -280 },
        { name: 'Over', description: 'Nikola Jokic', point: 34.5, price: 240 },
        { name: 'Over', description: 'Kawhi Leonard', point: 19.5, price: -320 },
        { name: 'Over', description: 'Kawhi Leonard', point: 29.5, price: 190 },
        { name: 'Over', description: 'Unknown Guy', point: 9.5, price: -200 },
      ],
    },
    {
      key: 'player_rebounds_alternate',
      outcomes: [
        { name: 'Over', description: 'Nikola Jokic', point: 9.5, price: -360 },
        { name: 'Over', description: 'Nikola Jokic', point: 14.5, price: 210 },
        { name: 'Over', description: 'Aaron Gordon', point: 5.5, price: -150 },
      ],
    },
  ],
});
const odds: EventOdds = {
  id: 'ev1',
  sport_key: 'basketball_nba',
  commence_time: commence,
  home_team: 'Los Angeles Clippers',
  away_team: 'Denver Nuggets',
  bookmakers: [book('draftkings', 0), book('hardrockbet', 10)],
};

async function main() {
  // name handling
  assert.equal(normName('Nikola Jokić'), normName('Nikola Jokic'));
  assert.equal(normName('Jaren Jackson Jr.'), normName('Jaren Jackson'));
  assert.equal(statFromRow('threes', { threePointFieldGoalsMade: 3, threePointFieldGoalsAttempted: 8 }), 3);
  assert.equal(statFromRow('pra', { points: 20, totalRebounds: 5, assists: 7 }), 32);

  const teams = await getTeams('nba');
  const home = matchTeam(teams, odds.home_team)!;
  const away = matchTeam(teams, odds.away_team)!;
  assert.equal(home.name, 'LA Clippers', 'sportsbook "Los Angeles Clippers" maps to ESPN "LA Clippers"');
  assert.equal(away.abbr, 'DEN');
  assert.equal(matchTeam(teams, 'Los Angeles Lakers')!.abbr, 'LAL');

  const { lines, bookTitles } = parseEventOdds('nba', odds, { [odds.home_team]: home.name, [odds.away_team]: away.name });
  assert.equal(bookTitles.hardrockbet, 'Hard Rock Bet');
  const clipSpread = lines.find((l) => l.statKey === 'margin' && l.subjectName === 'LA Clippers' && l.point === -3.5)!;
  assert.ok(clipSpread, 'Clippers +3.5 stored as margin > -3.5');
  assert.equal(clipSpread.marketKey, 'spreads');
  assert.equal(clipSpread.prices[0].opposingPrice, -110, 'spread paired with the other team');
  const mlLine = lines.find((l) => l.statKey === 'margin' && l.subjectName === 'LA Clippers' && l.point === 0)!;
  assert.ok(mlLine.prices.some((p) => p.price === 140 && p.opposingPrice === -150), 'moneyline paired, best book kept');
  const tot = lines.filter((l) => l.statKey === 'game_points' && l.point === 228.5);
  assert.equal(tot.length, 2, 'main + alt 228.5 merged into one line per side');
  assert.ok(tot.every((l) => l.marketKey === 'totals'));
  const jokAlt = lines.find((l) => l.subjectName === 'Nikola Jokic' && l.statKey === 'points' && l.point === 24.5)!;
  assert.equal(jokAlt.prices[0].opposingPrice, undefined, 'milestone alts have no under');

  const homeRef: TeamRef = { espnId: home.espnId, name: home.name, abbr: home.abbr };
  const awayRef: TeamRef = { espnId: away.espnId, name: away.name, abbr: away.abbr };
  const { getInjuries } = await import('../lib/data/espn');
  const injuries = await getInjuries('nba');
  assert.equal(injuries[0].athleteId, '3064290');

  const ctx = await buildEventContexts({ sport: 'nba', home: homeRef, away: awayRef, commenceTime: commence, lines, injuries });
  const tKey = subjectKey('team', 'LA Clippers', 'team_points');
  assert.ok(ctx.contexts.get(tKey)!.history.length === 102 - 0 || ctx.contexts.get(tKey)!.history.length > 90, 'two seasons of team games');
  assert.ok(ctx.contexts.has(subjectKey('team', 'Denver Nuggets', 'margin')));
  assert.ok(ctx.contexts.has(subjectKey('game', 'Game', 'game_points')));
  const jok = ctx.contexts.get(subjectKey('player', 'Nikola Jokic', 'points'))!;
  assert.ok(jok, 'Jokic matched despite accent');
  assert.ok(jok.history.every((h) => h.value < 99), 'preseason excluded');
  assert.equal(ctx.subjectIds.get(subjectKey('player', 'Nikola Jokic', 'points')), '3112335');
  assert.ok(!ctx.contexts.has(subjectKey('player', 'Aaron Gordon', 'rebounds')), 'OUT player gets no legs');
  assert.ok(!ctx.contexts.has(subjectKey('player', 'Unknown Guy', 'points')));
  assert.ok(ctx.gameNotes.some((n) => n.includes('Aaron Gordon OUT')), 'key absence detected');
  assert.ok((jok.adjNotes ?? []).some((n) => n.includes('More shots to go around')), 'teammate-out usage bump');
  assert.ok((ctx.contexts.get(subjectKey('team', 'Denver Nuggets', 'team_points'))!.projectionAdj ?? 0) < 0, 'team total adjusted down');

  const legs = buildCandidates({
    sport: 'nba',
    oddsEventId: odds.id,
    espnEventId: '401999999',
    commenceTime: commence,
    homeTeam: homeRef,
    awayTeam: awayRef,
    lines,
    contexts: ctx.contexts,
    subjectIds: ctx.subjectIds,
    bookTitles,
  });
  const sels = legs.map((l) => l.selection);
  for (const s of ['Clippers +3.5', 'Nuggets -3.5', 'Clippers ML', 'Nuggets/Clippers Over 228.5', 'Clippers team Over 104.5', 'Nikola Jokic Over 24.5 points', 'Kawhi Leonard Over 29.5 points']) {
    assert.ok(sels.includes(s), `missing selection ${s}; have ${sels.slice(0, 40).join(' | ')}`);
  }
  const main = legs.find((l) => l.selection === 'Nuggets/Clippers Over 228.5')!;
  assert.equal(main.lineType, 'main');
  assert.equal(legs.find((l) => l.selection === 'Nikola Jokic Over 34.5 points')!.mainLine, 28.5);
  assert.ok(legs.find((l) => l.subjectName === 'Nikola Jokic')!.flags.some((f) => f.includes('More shots to go around')));
  const gameLeg = legs.find((l) => l.subjectType === 'game')!;
  assert.ok(gameLeg.h2h.games >= 8, 'head-to-head games found');

  const stored = trimPool(legs);
  assert.ok(stored.length <= legs.length && stored.some((l) => l.lineType === 'main'));
  const tickets = buildAllTickets('nba', legs);
  const board = streakBoard(legs, {}, 5);

  console.log(`fetches: ${fetched.length}, lines: ${lines.length}, legs: ${legs.length}, stored: ${stored.length}, tickets: ${tickets.length}, streaks: ${board.length}`);
  for (const l of legs.filter((x) => x.edge > 0).sort((a, b) => b.edge - a.edge).slice(0, 4)) {
    console.log(`  ${l.selection} ${l.price} (${l.book}) model ${(l.modelProb * 100).toFixed(0)}% edge ${(l.edge * 100).toFixed(1)}%`);
  }
  // ---- free data mode: model-priced ladders, no sportsbook prices at all ----
  const jokHist = ctx.contexts.get(subjectKey('player', 'Nikola Jokic', 'points'))!.history.map((h) => h.value);
  const ladder = modelLadder('player', 'Nikola Jokic', 'points', jokHist);
  assert.ok(ladder.length >= 5 && ladder.every((l) => l.point % 1 === 0.5), 'milestone rungs on .5');
  assert.ok(ladder.some((l) => l.side === 'Over') && ladder.some((l) => l.side === 'Under'), 'player ladders price both overs and unders');
  assert.equal(ladder.filter((l) => l.lineType === 'main' && l.side === 'Over').length, 1, 'one main line per side');
  assert.equal(ladder.filter((l) => l.lineType === 'main' && l.side === 'Under').length, 1, 'one main line per side');
  const marginLadder = modelLadder('team', 'LA Clippers', 'margin', ctx.contexts.get(subjectKey('team', 'LA Clippers', 'margin'))!.history.map((h) => h.value));
  assert.ok(marginLadder.some((l) => l.point === 0), 'moneyline rung');
  const totLadder = modelLadder('team', 'LA Clippers', 'team_points', ctx.contexts.get(tKey)!.history.map((h) => h.value));
  assert.ok(totLadder.some((l) => l.side === 'Under') && totLadder.some((l) => l.side === 'Over'));
  const modelLegs = buildCandidates({
    sport: 'nba',
    oddsEventId: 'espn-1',
    espnEventId: '1',
    commenceTime: commence,
    homeTeam: homeRef,
    awayTeam: awayRef,
    lines: [...ladder, ...marginLadder, ...totLadder],
    contexts: ctx.contexts,
    subjectIds: ctx.subjectIds,
  });
  assert.ok(modelLegs.length > 10);
  for (const l of modelLegs) {
    assert.equal(l.pricing, 'model');
    assert.equal(l.book, 'Model line');
    assert.ok(l.fairPrice !== undefined && Math.abs(l.edge - 0.03) < 0.006, 'target price builds in a 3% margin');
    assert.ok(l.reasons[0].includes('or better'));
  }
  const ml = modelLegs.find((l) => l.selection === 'Clippers ML');
  assert.ok(ml, 'model moneyline leg');
  const modelTickets = buildAllTickets('nba', modelLegs);
  console.log(`model-only: ${modelLegs.length} legs, ${modelTickets.length} tickets; e.g. ${modelLegs[0].selection} target ${modelLegs[0].price} (fair ${modelLegs[0].fairPrice})`);

  // Memo: the same gamelog is fetched once per run
  await getTwoSeasonPlayerGames('nba', '3112335');
  assert.equal(fetched.filter((u) => u.includes('athletes/3112335/gamelog')).length, 2);
  console.log('Pipeline tests passed.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
