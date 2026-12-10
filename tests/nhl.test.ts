// Hockey: stat mapping, small-number ladders, Poisson pricing, live box scores and mixed-sport tickets.
import assert from 'node:assert/strict';
import { statFromRow, matchTeam, currentSeason, type EspnTeam } from '../lib/data/espn';
import { modelLadder } from '../lib/engine/ladders';
import { modelProbability, project } from '../lib/engine/features';
import { buildAllTickets, exposureKey } from '../lib/engine/tiers';
import { parseSummary } from '../lib/data/live';
import { liveFor } from '../lib/liveview';
import { parseSport, type CandidateLeg, type GameLogEntry, type SubjectContext } from '../lib/engine/types';
import type { LegView } from '../lib/view';

// --- game-log rows (skater and goalie)
const skater = { goals: 1, assists: 2, points: 3, shotsTotal: 5, blockedShots: 1, powerPlayGoals: 1, powerPlayAssists: 0 };
assert.equal(statFromRow('goals', skater), 1);
assert.equal(statFromRow('points', skater), 3);
assert.equal(statFromRow('shots_on_goal', skater), 5);
assert.equal(statFromRow('blocked_shots', skater), 1);
assert.equal(statFromRow('pp_points', skater), 1);
assert.equal(statFromRow('points', { goals: 0, assists: 2 }), 2, 'points from goals + assists when not listed');
assert.equal(statFromRow('saves', { saves: 31, goalsAgainst: 2 }), 31);
assert.equal(statFromRow('points', { points: 27 }), 27, 'NBA points unchanged');

assert.equal(currentSeason('nhl', new Date('2026-12-09T12:00:00Z')), 2027);
const teams: EspnTeam[] = [{ espnId: '10', name: 'Montreal Canadiens', abbr: 'MTL', nickname: 'Canadiens', location: 'Montreal' }];
assert.equal(matchTeam(teams, 'Montréal Canadiens')?.abbr, 'MTL', 'accents ignored');

// --- ladders move in ones for hockey
const goalsLadder = modelLadder('team', 'Rangers', 'team_points', [3, 2, 4, 3, 5, 1, 3, 2, 4, 3], 'nhl');
assert.ok(goalsLadder.length >= 6 && goalsLadder.every((l) => l.point % 1 === 0.5 && l.point < 7), `team goals rungs: ${goalsLadder.map((l) => l.point).join(',')}`);
const sog = modelLadder('player', 'Auston Matthews', 'shots_on_goal', [4, 5, 3, 6, 4, 5, 2, 4, 5, 4], 'nhl');
assert.ok(sog.some((l) => l.side === 'Under') && sog.some((l) => l.point === 3.5 || l.point === 4.5));
const anytime = modelLadder('player', 'Auston Matthews', 'goals', [1, 0, 0, 2, 1, 0, 1, 0, 0, 1], 'nhl');
assert.deepEqual(anytime.map((l) => `${l.side} ${l.point}`), ['Over 0.5'], 'anytime goal only');
assert.ok(modelLadder('team', 'Lakers', 'team_points', Array(10).fill(112)).every((l) => l.point > 90), 'NBA ladders unchanged');

// --- Poisson pricing for hockey goals
const ref = (id: string, name: string, abbr: string) => ({ espnId: id, name, abbr });
const hist: GameLogEntry[] = Array.from({ length: 30 }, (_, i) => ({
  eventId: String(i), date: new Date(Date.now() - (i + 1) * 2 * 86400e3).toISOString(), season: 2027,
  opponentId: '9', opponentName: 'X', home: i % 2 === 0, value: [3, 2, 4, 3, 5, 1][i % 6],
}));
const ctx: SubjectContext = { history: hist, team: ref('1', 'New York Rangers', 'NYR'), opponent: ref('9', 'Boston Bruins', 'BOS'), isHome: true, currentSeason: 2027 };
const proj = project(ctx, 'nhl', 'team', 'team_points');
assert.ok(proj.mean > 2.4 && proj.mean < 3.6, `projected goals ${proj.mean}`);
const values = hist.map((h) => h.value);
const over25 = modelProbability(values, 2.5, 'Over', 'team_points', proj, 'nhl', 0, 0).modelProb;
const over45 = modelProbability(values, 4.5, 'Over', 'team_points', proj, 'nhl', 0, 0).modelProb;
assert.ok(over25 > 0.45 && over25 < 0.8 && over45 < 0.3 && over45 < over25, `P(o2.5)=${over25.toFixed(2)} P(o4.5)=${over45.toFixed(2)}`);

// --- live hockey box score (forwards + goalies)
const live = parseSummary('nhl', '401800001', {
  header: { competitions: [{ status: { type: { state: 'in', shortDetail: '12:40 - 2nd' } }, competitors: [{ team: { id: '1' }, score: '2' }, { team: { id: '9' }, score: '1' }] }] },
  boxscore: {
    players: [
      {
        team: { id: '1' },
        statistics: [
          { name: 'forwards', keys: ['blockedShots', 'hits', 'goals', 'assists', 'shotsTotal', 'plusMinus'], athletes: [{ athlete: { id: '77' }, stats: ['1', '2', '1', '1', '4', '1'] }] },
          { name: 'goalies', keys: ['goalsAgainst', 'shotsAgainst', 'saves', 'savePct'], athletes: [{ athlete: { id: '30' }, stats: ['1', '19', '18', '.947'] }] },
        ],
      },
    ],
  },
});
assert.equal(live.players['77'].points, 2);
assert.equal(live.players['77'].shots_on_goal, 4);
assert.equal(live.players['30'].saves, 18);
const g = new Map([['nhl:401800001', live]]);
const soon = new Date(Date.now() - 3600e3).toISOString();
const view = (track: LegView['track']): LegView => ({
  selection: 'x', label: 'x', matchup: 'BOS @ NYR', commenceTime: soon, lineType: 'alt', price: -150, book: 'DK', modelProb: 0.6,
  impliedProb: 0.6, edge: 0, streak: 0, hitL10: '', h2h: '', reasons: [], flags: [], result: 'pending', track,
});
const total = liveFor(view({ sport: 'nhl', eventId: '401800001', subjectType: 'game', statKey: 'game_points', side: 'Over', line: 5.5 }), g)!;
assert.equal(total.value, '3 / 5.5 GOALS');
assert.equal(total.label, 'Needs 3');
const saves = liveFor(view({ sport: 'nhl', eventId: '401800001', subjectType: 'player', subjectId: '30', statKey: 'saves', side: 'Over', line: 24.5 }), g)!;
assert.equal(saves.label, 'Needs 7');

// --- mixed-sport tickets draw from several sports and keep each leg's own sport
const mk = (sport: 'nba' | 'nhl', i: number): CandidateLeg =>
  ({
    id: `${sport}-${i}`, sport, oddsEventId: `${sport}-ev${i % 6}`, espnEventId: `${i}`, commenceTime: new Date(Date.now() + 5 * 3600e3).toISOString(),
    matchup: `${sport} game ${i % 6}`, homeTeam: ref('1', 'H', 'H'), awayTeam: ref('2', 'A', 'A'), marketKey: 'm', marketLabel: 'm',
    selection: `${sport} player ${i} Over`, lineType: 'alt', pricing: 'book', subjectType: 'player', subjectName: `${sport} player ${i}`,
    subjectEspnId: `${i}`, statKey: 'points', side: 'Over', line: 0.5, price: -180 - (i % 5) * 40, book: 'DK', impliedProb: 0.66,
    fairProb: 0.66, modelProb: 0.78 + (i % 7) * 0.025, edge: 0.06, ev: 0.05, projection: 1, stdev: 1, sample: 30, hitL5: '5/5',
    hitL10: '9/10', hitSeason: '20/25', h2h: '', streak: 6, oppositeStreak: 0, confidence: 0.7, riskClass: 'core',
    hiddenHitRate: false, reasons: ['r'], flags: [],
  }) as unknown as CandidateLeg;
const mixPool = [...Array.from({ length: 40 }, (_, i) => mk('nba', i)), ...Array.from({ length: 40 }, (_, i) => mk('nhl', i))];
const mixed = buildAllTickets('mix', mixPool);
assert.ok(mixed.length >= 4 && mixed.every((t) => t.sport === 'mix'), 'mix tickets built');
assert.ok(mixed.some((t) => new Set(t.legs.map((l) => l.sport)).size > 1), 'at least one ticket mixes sports');
assert.ok(mixed.flatMap((t) => t.legs).every((l) => l.sport === 'nba' || l.sport === 'nhl'), 'legs keep their own sport for grading');
const subjects = mixed.flatMap((t) => [...new Set(t.legs.map(exposureKey))]);
assert.equal(subjects.length, new Set(subjects).size, 'no repeats across mixed tickets');
assert.equal(parseSport('NHL'), 'nhl');
assert.equal(parseSport('mix', false), 'nba');

console.log(`NHL tests passed. P(team o2.5)=${(over25 * 100).toFixed(0)}% o4.5=${(over45 * 100).toFixed(0)}%; mix tickets: ${mixed.map((t) => `${t.tier}:${t.legs.length}`).join(' ')}`);
