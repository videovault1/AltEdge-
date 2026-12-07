// Live tracking: parse ESPN game summaries and place each leg against its line.
import assert from 'node:assert/strict';
import { parseSummary } from '../lib/data/live';
import { liveFor, trackable } from '../lib/liveview';
import type { LegView } from '../lib/view';

const soon = new Date(Date.now() - 60 * 60_000).toISOString(); // tipped off an hour ago

function leg(track: LegView['track'], extra: Partial<LegView> = {}): LegView {
  return {
    selection: 'x', label: 'x', matchup: 'GS @ NO', commenceTime: soon, lineType: 'alt', price: -200, book: 'DK',
    modelProb: 0.7, impliedProb: 0.66, edge: 0.04, streak: 3, hitL10: '7/10', h2h: '', reasons: [], flags: [], result: 'pending',
    track, ...extra,
  };
}

// NBA: third quarter, Zion 12 pts / 5 reb, Bey 3 reb, Curry DNP.
const nba = parseSummary('nba', '401937106', {
  header: {
    competitions: [
      {
        status: { type: { state: 'in', shortDetail: '4:12 - 3rd' } },
        competitors: [
          { team: { id: '3' }, score: '81' },
          { team: { id: '9' }, score: '78' },
        ],
      },
    ],
  },
  boxscore: {
    players: [
      {
        team: { id: '3' },
        statistics: [
          {
            keys: ['minutes', 'fieldGoalsMade-fieldGoalsAttempted', 'threePointFieldGoalsMade-threePointFieldGoalsAttempted', 'rebounds', 'assists', 'steals', 'blocks', 'turnovers', 'points'],
            athletes: [
              { athlete: { id: '4395628' }, stats: ['24', '5-9', '0-1', '5', '3', '1', '0', '2', '12'] },
              { athlete: { id: '4065648' }, stats: ['20', '2-6', '1-4', '3', '1', '0', '0', '1', '6'] },
            ],
          },
        ],
      },
      { team: { id: '9' }, statistics: [{ keys: ['minutes', 'points'], athletes: [{ athlete: { id: '3975' }, didNotPlay: true, stats: [] }] }] },
    ],
  },
});
assert.equal(nba.state, 'in');
assert.equal(nba.players['4395628'].points, 12);
assert.equal(nba.players['4395628'].rebounds, 5);
assert.equal(nba.players['4395628'].pra, 20);
assert.equal(nba.players['4065648'].threes, 1);
assert.ok(!nba.players['3975'], 'DNP players are left out');

const games = new Map([['nba:401937106', nba]]);
const zion = liveFor(leg({ sport: 'nba', eventId: '401937106', subjectType: 'player', subjectId: '4395628', statKey: 'points', side: 'Over', line: 14.5 }), games)!;
assert.equal(zion.state, 'live');
assert.equal(zion.label, 'Needs 3');
assert.equal(zion.value, '12 / 14.5 PTS');
const bey = liveFor(leg({ sport: 'nba', eventId: '401937106', subjectType: 'player', subjectId: '4065648', statKey: 'rebounds', side: 'Over', line: 2.5 }), games)!;
assert.equal(bey.state, 'hit', 'over is locked once past the line');
const under = liveFor(leg({ sport: 'nba', eventId: '401937106', subjectType: 'player', subjectId: '4395628', statKey: 'assists', side: 'Under', line: 2.5 }), games)!;
assert.equal(under.state, 'miss', 'under busts once past the line');
const curry = liveFor(leg({ sport: 'nba', eventId: '401937106', subjectType: 'player', subjectId: '3975', statKey: 'points', side: 'Over', line: 20.5 }), games)!;
assert.equal(curry.state, 'waiting');
const teamOver = liveFor(leg({ sport: 'nba', eventId: '401937106', subjectType: 'team', subjectId: '9', statKey: 'team_points', side: 'Over', line: 95.5 }), games)!;
assert.equal(teamOver.label, 'Needs 18');
const total = liveFor(leg({ sport: 'nba', eventId: '401937106', subjectType: 'game', statKey: 'game_points', side: 'Under', line: 229.5 }), games)!;
assert.equal(total.current, 159);
assert.equal(total.state, 'live');
const spread = liveFor(leg({ sport: 'nba', eventId: '401937106', subjectType: 'team', subjectId: '9', statKey: 'margin', side: 'Over', line: -3.5 }), games)!;
assert.equal(spread.value, 'Down 3');
assert.equal(spread.label, 'Covering by 0.5');
const graded = leg({ sport: 'nba', eventId: '401937106', subjectType: 'player', subjectId: '4395628', statKey: 'points', side: 'Over', line: 14.5 }, { result: 'won' });
assert.ok(!trackable(graded), 'graded legs are not tracked');
const later = leg({ sport: 'nba', eventId: '401937106', subjectType: 'player', subjectId: '4395628', statKey: 'points', side: 'Over', line: 14.5 }, { commenceTime: new Date(Date.now() + 3 * 3600_000).toISOString() });
assert.ok(!trackable(later), 'games that have not started are not tracked');

// NFL final: QB passing, RB rushing + receiving TD.
const nfl = parseSummary('nfl', '401873108', {
  header: { competitions: [{ status: { type: { state: 'post', shortDetail: 'Final' } }, competitors: [{ team: { id: '26' }, score: 27 }, { team: { id: '6' }, score: 17 }] }] },
  boxscore: {
    players: [
      {
        team: { id: '26' },
        statistics: [
          { name: 'passing', keys: ['completions/passingAttempts', 'passingYards', 'yardsPerPassAttempt', 'passingTouchdowns', 'interceptions'], athletes: [{ athlete: { id: '100' }, stats: ['24/33', '268', '8.1', '2', '1'] }] },
          { name: 'rushing', keys: ['rushingAttempts', 'rushingYards', 'yardsPerRushAttempt', 'rushingTouchdowns', 'longRushing'], athletes: [{ athlete: { id: '200' }, stats: ['18', '84', '4.7', '0', '19'] }] },
          { name: 'receiving', keys: ['receptions', 'receivingYards', 'yardsPerReception', 'receivingTouchdowns', 'longReception'], athletes: [{ athlete: { id: '200' }, stats: ['3', '22', '7.3', '1', '11'] }] },
          { name: 'interceptions', keys: ['interceptions', 'interceptionYards'], athletes: [{ athlete: { id: '300' }, stats: ['1', '12'] }] },
        ],
      },
    ],
  },
});
assert.equal(nfl.players['100'].pass_yds, 268);
assert.equal(nfl.players['100'].pass_completions, 24);
assert.equal(nfl.players['100'].pass_interceptions, 1);
assert.equal(nfl.players['200'].rush_reception_yds, 106);
assert.equal(nfl.players['200'].anytime_td, 1);
assert.ok(!nfl.players['300'], 'defensive categories are ignored');
const nflGames = new Map([['nfl:401873108', nfl]]);
const qb = liveFor(leg({ sport: 'nfl', eventId: '401873108', subjectType: 'player', subjectId: '100', statKey: 'pass_yds', side: 'Over', line: 274.5 }), nflGames)!;
assert.equal(qb.state, 'miss', 'final and short of an over = missed');
const td = liveFor(leg({ sport: 'nfl', eventId: '401873108', subjectType: 'player', subjectId: '200', statKey: 'anytime_td', side: 'Over', line: 0.5 }), nflGames)!;
assert.equal(td.state, 'hit');
const ml = liveFor(leg({ sport: 'nfl', eventId: '401873108', subjectType: 'team', subjectId: '26', statKey: 'margin', side: 'Over', line: 0 }), nflGames)!;
assert.equal(ml.state, 'hit');

console.log('Live tests passed.');
