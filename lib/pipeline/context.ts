// Builds the engine's SubjectContexts for one game: team/game/margin histories, opponent
// strength, rest, injuries ("variables that changed") and player game logs (last 2 seasons).
import type { GameLogEntry, MarketLine, Sport, SubjectContext, TeamRef } from '../engine/types';
import { subjectKey } from '../engine/candidates';
import { mean } from '../engine/math';
import {
  currentSeason,
  getRoster,
  getTwoSeasonGames,
  getTwoSeasonPlayerGames,
  normName,
  statFromRow,
  type Injury,
  type PlayerGame,
  type TeamGame,
} from '../data/espn';
import { mapLimit } from '../data/http';

const MAX_PLAYERS_PER_GAME: Record<Sport, number> = { nba: 16, nfl: 18, nhl: 18, mma: 0 };
const OUT_STATUSES = ['out', 'doubtful', 'suspension', 'injured reserve'];
const isOut = (s: string) => OUT_STATUSES.some((x) => s.toLowerCase().includes(x));

function blend(values: number[], recentN: number): number {
  if (!values.length) return 0;
  return 0.45 * mean(values.slice(0, recentN)) + 0.35 * mean(values.slice(0, recentN * 3)) + 0.2 * mean(values);
}

function teamSeries(games: TeamGame[], f: (g: TeamGame) => number): GameLogEntry[] {
  return games.map((g) => ({
    eventId: g.eventId,
    date: g.date,
    season: g.season,
    opponentId: g.oppId,
    opponentName: g.oppName,
    home: g.home,
    value: f(g),
  }));
}

interface KeyAbsence {
  player: string;
  teamId: string;
  status: string;
  teamAdj: number; // change to the team's projected points
  usageTag?: 'scorer' | 'qb' | 'skill';
  note: string;
}

/** Works out which absences actually matter, and how much, from the injured players' own logs. */
async function keyAbsences(sport: Sport, injuries: Injury[], teamGames: Map<string, TeamGame[]>): Promise<KeyAbsence[]> {
  const relevant = injuries.filter((i) => teamGames.has(i.teamId) && isOut(i.status) && i.athleteId);
  const season = currentSeason(sport);
  const results = await mapLimit(relevant, 4, async (inj): Promise<KeyAbsence | undefined> => {
    const logs = (await getTwoSeasonPlayerGames(sport, inj.athleteId!)).filter((g) => g.season === season);
    if (logs.length < 3) return undefined;
    const recentTeamEvents = new Set((teamGames.get(inj.teamId) ?? []).slice(0, 3).map((g) => g.eventId));
    const playedRecently = logs.filter((g) => recentTeamEvents.has(g.eventId)).length >= 2;
    // If he has already been out, recent team form already reflects it.
    const weight = playedRecently ? 1 : 0.3;
    const avg = (k: string) => mean(logs.map((g) => statFromRow(k, g.stats) ?? 0));
    const tail = playedRecently ? '' : ' (already missing recent games, partly priced into form)';
    if (sport === 'nba') {
      const ppg = avg('points');
      if (ppg < 12) return undefined;
      const adj = -0.25 * ppg * weight;
      return { player: inj.player, teamId: inj.teamId, status: inj.status, teamAdj: adj, usageTag: 'scorer', note: `${inj.player} ${inj.status.toUpperCase()} (${ppg.toFixed(1)} ppg)${tail}` };
    }
    if (sport === 'nhl') {
      // A top scorer out takes a little off his team's goals; depth players barely move it.
      const ppg = avg('points');
      if (ppg < 0.75) return undefined;
      return { player: inj.player, teamId: inj.teamId, status: inj.status, teamAdj: -0.15 * weight, usageTag: 'scorer', note: `${inj.player} ${inj.status.toUpperCase()} (${ppg.toFixed(2)} pts/game)${tail}` };
    }
    if (inj.position === 'QB' && avg('pass_yds') >= 150) {
      return { player: inj.player, teamId: inj.teamId, status: inj.status, teamAdj: -3.5 * weight, usageTag: 'qb', note: `QB ${inj.player} ${inj.status.toUpperCase()}${tail}` };
    }
    const scrimmage = avg('rush_reception_yds');
    if (scrimmage >= 60) {
      return { player: inj.player, teamId: inj.teamId, status: inj.status, teamAdj: -1.0 * weight, usageTag: 'skill', note: `${inj.player} ${inj.status.toUpperCase()} (${scrimmage.toFixed(0)} scrimmage yds/g)${tail}` };
    }
    return undefined;
  });
  return results.filter((r): r is KeyAbsence => !!r);
}

export interface EventContextInput {
  sport: Sport;
  home: TeamRef;
  away: TeamRef;
  commenceTime: string;
  lines: MarketLine[];
  injuries: Injury[];
}

export interface EventContextOutput {
  contexts: Map<string, SubjectContext>;
  subjectIds: Map<string, string>;
  gameNotes: string[];
}

export async function buildEventContexts(input: EventContextInput): Promise<EventContextOutput> {
  const { sport, home, away, commenceTime, lines, injuries } = input;
  const season = currentSeason(sport);
  const recentN = sport === 'nfl' ? 5 : 10;
  const contexts = new Map<string, SubjectContext>();
  const subjectIds = new Map<string, string>();

  const [homeGames, awayGames] = await Promise.all([
    getTwoSeasonGames(sport, home.espnId),
    getTwoSeasonGames(sport, away.espnId),
  ]);
  const gamesBy = new Map<string, TeamGame[]>([
    [home.espnId, homeGames],
    [away.espnId, awayGames],
  ]);

  // League scoring baseline from every team-game in both schedules this season.
  const seasonPts = [...homeGames, ...awayGames]
    .filter((g) => g.season === season)
    .flatMap((g) => [g.teamPoints, g.oppPoints]);
  const leagueAvg = mean(seasonPts.length >= 20 ? seasonPts : [...homeGames, ...awayGames].flatMap((g) => [g.teamPoints, g.oppPoints]));

  const absences = await keyAbsences(sport, injuries, gamesBy);
  const gameNotes = absences.map((a) => a.note);
  const adjFor = (teamId: string) => absences.filter((a) => a.teamId === teamId).reduce((s, a) => s + a.teamAdj, 0);

  const restDays = (games: TeamGame[]) => {
    if (!games.length) return undefined;
    const ms = new Date(commenceTime).getTime() - new Date(games[0].date).getTime();
    return Math.max(0, Math.round(ms / 864e5) - 1);
  };

  for (const [team, opp, isHome] of [
    [home, away, true],
    [away, home, false],
  ] as const) {
    const games = gamesBy.get(team.espnId)!;
    const oppGames = gamesBy.get(opp.espnId)!;
    const oppDefense = {
      allowedAvg: mean(oppGames.slice(0, 15).map((g) => g.oppPoints)),
      leagueAvg,
      games: Math.min(15, oppGames.length),
    };
    const teamNotes = absences.filter((a) => a.teamId === team.espnId).map((a) => a.note);
    const oppNotes = absences.filter((a) => a.teamId === opp.espnId).map((a) => `Opponent: ${a.note}`);
    const base = { team, opponent: opp, isHome, currentSeason: season, restDays: restDays(games) };

    const tKey = subjectKey('team', team.name, 'team_points');
    contexts.set(tKey, {
      ...base,
      history: teamSeries(games, (g) => g.teamPoints),
      oppDefense,
      projectionAdj: adjFor(team.espnId),
      adjNotes: [...teamNotes, ...oppNotes],
    });
    subjectIds.set(tKey, team.espnId);

    const mKey = subjectKey('team', team.name, 'margin');
    contexts.set(mKey, {
      ...base,
      history: teamSeries(games, (g) => g.teamPoints - g.oppPoints),
      oppNet: blend(teamSeries(oppGames, (g) => g.teamPoints - g.oppPoints).map((h) => h.value), recentN),
      projectionAdj: adjFor(team.espnId) - adjFor(opp.espnId),
      adjNotes: [...teamNotes, ...oppNotes],
    });
    subjectIds.set(mKey, team.espnId);
  }

  const gKey = subjectKey('game', 'Game', 'game_points');
  contexts.set(gKey, {
    team: home,
    opponent: away,
    isHome: true,
    currentSeason: season,
    restDays: restDays(homeGames),
    history: teamSeries(homeGames, (g) => g.teamPoints + g.oppPoints),
    secondaryHistory: teamSeries(awayGames, (g) => g.teamPoints + g.oppPoints),
    projectionAdj: adjFor(home.espnId) + adjFor(away.espnId),
    adjNotes: gameNotes,
  });

  // ---------- players ----------
  const playerLines = lines.filter((l) => l.subjectType === 'player');
  const counts = new Map<string, number>();
  for (const l of playerLines) counts.set(l.subjectName, (counts.get(l.subjectName) ?? 0) + 1);
  const names = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, MAX_PLAYERS_PER_GAME[sport])
    .map(([n]) => n);

  const [homeRoster, awayRoster] = await Promise.all([
    getRoster(sport, home.espnId).catch(() => []),
    getRoster(sport, away.espnId).catch(() => []),
  ]);
  const roster = [...homeRoster, ...awayRoster];
  const byName = new Map(roster.map((p) => [normName(p.name), p]));

  await mapLimit(names, 6, async (name) => {
    const player = byName.get(normName(name));
    if (!player) return;
    const injury = injuries.find((i) => normName(i.player) === normName(name));
    if (injury && isOut(injury.status)) return; // not playing: no legs
    const isHome = player.teamId === home.espnId;
    const team = isHome ? home : away;
    const opp = isHome ? away : home;
    const logs: PlayerGame[] = await getTwoSeasonPlayerGames(sport, player.id);
    if (!logs.length) return;
    const oppGames = gamesBy.get(opp.espnId)!;
    const teammatesOut = absences.filter((a) => a.teamId === team.espnId && a.player !== name);
    const statKeys = [...new Set(playerLines.filter((l) => l.subjectName === name).map((l) => l.statKey))];

    for (const statKey of statKeys) {
      const history: GameLogEntry[] = [];
      for (const g of logs) {
        const v = statFromRow(statKey, g.stats);
        if (v === undefined) continue;
        history.push({
          eventId: g.eventId,
          date: g.date,
          season: g.season,
          opponentId: g.oppId,
          opponentName: g.oppName,
          home: g.home,
          value: v,
          minutes: g.stats.minutes,
        });
      }
      if (!history.length) continue;

      const notes: string[] = [];
      let adj = 0;
      const seasonAvg = mean(history.filter((h) => h.season === season).map((h) => h.value));
      if (sport === 'nba' && ['points', 'assists', 'threes', 'pra', 'pa', 'pr'].includes(statKey)) {
        const outScorers = teammatesOut.filter((a) => a.usageTag === 'scorer' && a.teamAdj < -2);
        if (outScorers.length) {
          adj += seasonAvg * 0.05 * Math.min(2, outScorers.length);
          notes.push(`Usage bump: ${outScorers.map((a) => a.player).join(', ')} out`);
        }
      }
      if (sport === 'nfl' && ['receptions', 'reception_yds', 'rush_reception_yds'].includes(statKey)) {
        if (teammatesOut.some((a) => a.usageTag === 'qb')) {
          adj -= seasonAvg * 0.08;
          notes.push('Starting QB out: downgrade');
        }
      }
      if (injury) notes.push(`${name} listed ${injury.status}${injury.detail ? `: ${injury.detail}` : ''}`);

      const key = subjectKey('player', name, statKey);
      contexts.set(key, {
        history,
        team,
        opponent: opp,
        isHome,
        currentSeason: season,
        oppDefense: {
          allowedAvg: mean(oppGames.slice(0, 15).map((g) => g.oppPoints)),
          leagueAvg,
          games: Math.min(15, oppGames.length),
        },
        restDays: restDays(gamesBy.get(team.espnId)!),
        projectionAdj: adj,
        adjNotes: notes,
      });
      subjectIds.set(key, player.id);
    }
  });

  return { contexts, subjectIds, gameNotes };
}
