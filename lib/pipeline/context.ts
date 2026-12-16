// Builds the engine's SubjectContexts for one game: team/game/margin histories, opponent
// strength, rest, injuries ("variables that changed") and player game logs (last 2 seasons).
import type { GameLogEntry, MarketLine, Sport, SubjectContext, TeamRef } from '../engine/types';
import { subjectKey } from '../engine/candidates';
import { mean, recencyWeights } from '../engine/math';
import { PARAMS } from '../engine/features';
import {
  currentSeason,
  getRoster,
  getTwoSeasonGames,
  getTwoSeasonPlayerGames,
  normName,
  statFromRow,
  volumeFromRow,
  type Injury,
  type PlayerGame,
  type TeamGame,
} from '../data/espn';
import { mapLimit } from '../data/http';
import type { WeatherImpact } from '../data/weather';

const MAX_PLAYERS_PER_GAME: Record<Sport, number> = { nba: 16, nfl: 18, nhl: 18, mma: 0 };
const OUT_STATUSES = ['out', 'doubtful', 'suspension', 'injured reserve'];
const isOut = (s: string) => OUT_STATUSES.some((x) => s.toLowerCase().includes(x));

function blend(values: number[], recentN: number): number {
  if (!values.length) return 0;
  return 0.45 * mean(values.slice(0, recentN)) + 0.35 * mean(values.slice(0, recentN * 3)) + 0.2 * mean(values);
}

/** Pseudo-games of league-average scoring mixed into a team's rate (hockey goals regress the most). */
const RATE_PRIOR_GAMES: Record<Sport, number> = { nba: 8, nfl: 4, nhl: 12, mma: 0 };

/** A team's recency-weighted points for or against over its last 30 games, shrunk toward the league. */
function teamRate(games: TeamGame[], f: (g: TeamGame) => number, sport: Sport, league: number): number {
  const vals = games.slice(0, 30).map(f);
  if (!vals.length) return league;
  const w = recencyWeights(vals.length, PARAMS[sport].halfLife);
  const k = RATE_PRIOR_GAMES[sport];
  return (vals.reduce((s, v, i) => s + v * w[i], 0) + k * league) / (w.reduce((s, x) => s + x, 0) + k);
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
  /** Games he played this season, for with/without splits of his teammates. */
  played?: Set<string>;
  /** He played most of his team's recent games, so his absence isn't in their recent form yet. */
  recentlyPlayed?: boolean;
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
    const split = { played: new Set(logs.map((g) => g.eventId)), recentlyPlayed: playedRecently };
    if (sport === 'nba') {
      const ppg = avg('points');
      if (ppg < 12) return undefined;
      const adj = -0.25 * ppg * weight;
      return { player: inj.player, teamId: inj.teamId, status: inj.status, teamAdj: adj, usageTag: 'scorer', note: `${inj.player} ${inj.status.toUpperCase()} (${ppg.toFixed(1)} ppg)${tail}`, ...split };
    }
    if (sport === 'nhl') {
      // A top scorer out takes a little off his team's goals; depth players barely move it.
      const ppg = avg('points');
      if (ppg < 0.75) return undefined;
      return { player: inj.player, teamId: inj.teamId, status: inj.status, teamAdj: -0.15 * weight, usageTag: 'scorer', note: `${inj.player} ${inj.status.toUpperCase()} (${ppg.toFixed(2)} pts/game)${tail}`, ...split };
    }
    if (inj.position === 'QB' && avg('pass_yds') >= 150) {
      return { player: inj.player, teamId: inj.teamId, status: inj.status, teamAdj: -3.5 * weight, usageTag: 'qb', note: `QB ${inj.player} ${inj.status.toUpperCase()}${tail}`, ...split };
    }
    const scrimmage = avg('rush_reception_yds');
    if (scrimmage >= 60) {
      return { player: inj.player, teamId: inj.teamId, status: inj.status, teamAdj: -1.0 * weight, usageTag: 'skill', note: `${inj.player} ${inj.status.toUpperCase()} (${scrimmage.toFixed(0)} scrimmage yds/g)${tail}`, ...split };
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
  /** NFL: forecast effects at the stadium (undefined for domes and calm days). */
  weather?: WeatherImpact;
}

/**
 * How much a player's stat moves with his team's expected scoring (the book's team total vs the team's
 * average). Projection systems weight the team total ~10-15%; points-type stats move almost one-for-one.
 */
const TEAM_TOTAL_ELASTICITY: Partial<Record<Sport, Record<string, number>>> = {
  nba: { points: 0.6, pra: 0.6, pa: 0.6, pr: 0.45, assists: 0.6, threes: 0.5, rebounds: 0.2 },
  nhl: { points: 0.8, assists: 0.8, goals: 0.8, pp_points: 0.6, shots_on_goal: 0.3 },
  nfl: { pass_yds: 0.5, pass_tds: 0.8, reception_yds: 0.5, receptions: 0.3, rush_yds: 0.4, rush_reception_yds: 0.45, anytime_td: 0.8 },
};

/** NBA: starters lose minutes in likely blowouts (players $8k+ fell ~3% short at 10+ point spreads). */
function blowoutMult(spread: number): number {
  return spread >= 10 ? 1 - Math.min(0.06, 0.03 + 0.004 * (spread - 10)) : 1;
}

/** Which weather multiplier applies to an NFL player stat. */
function weatherMult(statKey: string, w: WeatherImpact): number {
  if (['pass_yds', 'pass_tds'].includes(statKey)) return w.pass;
  if (statKey === 'pass_completions') return w.catches;
  if (['reception_yds', 'longest_reception'].includes(statKey)) return w.receive;
  if (statKey === 'receptions') return w.catches;
  if (['rush_yds', 'rush_attempts'].includes(statKey)) return w.rush;
  if (statKey === 'rush_reception_yds') return (w.rush + w.receive) / 2;
  return 1;
}

export interface EventContextOutput {
  contexts: Map<string, SubjectContext>;
  subjectIds: Map<string, string>;
  gameNotes: string[];
}

export async function buildEventContexts(input: EventContextInput): Promise<EventContextOutput> {
  const { sport, home, away, commenceTime, lines, injuries, weather } = input;
  const weatherNotes = weather?.notes ?? [];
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

  // Matchup ratings for team and game totals: each side's attack and defense vs the league.
  const ratings = {
    league: leagueAvg,
    home: {
      for: teamRate(homeGames, (g) => g.teamPoints, sport, leagueAvg),
      against: teamRate(homeGames, (g) => g.oppPoints, sport, leagueAvg),
      rest: restDays(homeGames),
    },
    away: {
      for: teamRate(awayGames, (g) => g.teamPoints, sport, leagueAvg),
      against: teamRate(awayGames, (g) => g.oppPoints, sport, leagueAvg),
      rest: restDays(awayGames),
    },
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
      ratings,
      projectionAdj: adjFor(team.espnId) + (weather ? weather.total / 2 : 0),
      adjNotes: [...teamNotes, ...oppNotes, ...weatherNotes],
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
    ratings,
    projectionAdj: adjFor(home.espnId) + adjFor(away.espnId) + (weather?.total ?? 0),
    adjNotes: [...gameNotes, ...weatherNotes],
  });

  // ---------- players ----------
  // What the books expect: each team's main team total, and the main spread (blowout risk).
  const isMain = (l: MarketLine) => (l.lineType ?? (l.marketKey.includes('alternate') ? 'alt' : 'main')) === 'main';
  const teamRatio = new Map<string, number>();
  for (const [team, games] of [
    [home, homeGames],
    [away, awayGames],
  ] as const) {
    const implied = lines.find((l) => l.subjectType === 'team' && l.statKey === 'team_points' && l.subjectName === team.name && l.side === 'Over' && isMain(l))?.point;
    const thisSeason = games.filter((g) => g.season === season).map((g) => g.teamPoints);
    const avg = mean(thisSeason.length >= 5 ? thisSeason : games.slice(0, 20).map((g) => g.teamPoints));
    if (implied && avg > 0) teamRatio.set(team.espnId, Math.min(1.2, Math.max(0.8, implied / avg)));
  }
  const spreads = lines.filter((l) => l.statKey === 'margin' && isMain(l) && l.point !== 0).map((l) => Math.abs(l.point));
  const spread = spreads.length ? Math.max(...spreads) : 0;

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
          volume: volumeFromRow(sport, statKey, g.stats),
        });
      }
      if (!history.length) continue;

      const notes: string[] = [];
      let adj = 0;
      const seasonHist = history.filter((h) => h.season === season);
      const seasonAvg = mean(seasonHist.map((h) => h.value));

      // With / without: how this player has actually done this season in games a now-out teammate missed.
      let splitMult = 1;
      for (const a of teammatesOut) {
        if (!a.played) continue;
        const without = seasonHist.filter((h) => !a.played!.has(h.eventId));
        const withHim = seasonHist.filter((h) => a.played!.has(h.eventId));
        if (without.length < 3 || withHim.length < 5) continue;
        const wAvg = mean(without.map((h) => h.value));
        const hAvg = mean(withHim.map((h) => h.value));
        if (!(hAvg > 0)) continue;
        let m = 1 + (without.length / (without.length + 6)) * (wAvg / hAvg - 1);
        if (!a.recentlyPlayed) m = 1 + 0.4 * (m - 1); // his absence is already in recent form
        splitMult *= Math.min(1.35, Math.max(0.8, m));
        notes.push(`${a.player} is out: without him this season it's been ${Math.round(wAvg * 10) / 10} a game over ${without.length} games, vs ${Math.round(hAvg * 10) / 10} with him`);
      }
      splitMult = Math.min(1.45, Math.max(0.75, splitMult));

      if (sport === 'nba' && splitMult === 1 && ['points', 'assists', 'threes', 'pra', 'pa', 'pr'].includes(statKey)) {
        const outScorers = teammatesOut.filter((a) => a.usageTag === 'scorer' && a.teamAdj < -2);
        if (outScorers.length) {
          adj += seasonAvg * 0.05 * Math.min(2, outScorers.length);
          notes.push(`More shots to go around with ${outScorers.map((a) => a.player).join(', ')} out`);
        }
      }
      if (sport === 'nfl' && splitMult === 1 && ['receptions', 'reception_yds', 'rush_reception_yds'].includes(statKey)) {
        if (teammatesOut.some((a) => a.usageTag === 'qb')) {
          adj -= seasonAvg * 0.08;
          notes.push('Starting QB is out, so we lowered this');
        }
      }
      if (injury) notes.push(`${name} listed ${injury.status}${injury.detail ? `: ${injury.detail}` : ''}`);
      let mult = splitMult * (sport === 'nfl' && weather ? weatherMult(statKey, weather) : 1);
      if (mult !== 1) notes.push(...weatherNotes);
      // The book's team total vs the team's usual scoring.
      const ratio = teamRatio.get(team.espnId);
      const e = TEAM_TOTAL_ELASTICITY[sport]?.[statKey] ?? 0;
      if (ratio && e) {
        mult *= 1 + e * (ratio - 1);
        if (Math.abs(ratio - 1) >= 0.04) notes.push(`The sportsbooks expect ${team.abbr} to score ${ratio > 1 ? 'more' : 'less'} than usual tonight (team total ${Math.abs(Math.round((ratio - 1) * 100))}% ${ratio > 1 ? 'above' : 'below'} their average)`);
      }
      // Blowouts: starters sit late.
      if (sport === 'nba' && spread >= 10) {
        const mins = logs.slice(0, 10).map((g) => g.stats.minutes ?? 0).filter((m) => m > 0);
        if (mins.length >= 5 && mean(mins) >= 28 && ['points', 'rebounds', 'assists', 'threes', 'pra', 'pa', 'pr', 'blocks', 'steals'].includes(statKey)) {
          mult *= blowoutMult(spread);
          notes.push(`Blowout risk: with a ${spread}-point spread, starters may sit late`);
        }
      }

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
        projectionMult: mult,
        adjNotes: notes,
      });
      subjectIds.set(key, player.id);
    }
  });

  return { contexts, subjectIds, gameNotes };
}
