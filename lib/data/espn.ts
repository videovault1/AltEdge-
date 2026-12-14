// ESPN public site endpoints (no key): teams, schedules/scores, rosters, player game logs, injuries.
import type { InjuryNote, Sport, TeamRef } from '../engine/types';
import { getJson, memoize } from './http';

const PATH: Record<Sport, string> = { nba: 'basketball/nba', nfl: 'football/nfl', nhl: 'hockey/nhl', mma: 'mma/ufc' };
const SITE = 'https://site.api.espn.com/apis/site/v2/sports';
const WEB = 'https://site.web.api.espn.com/apis/common/v3/sports';

/** ESPN season label: NBA/NHL 2026-27 is 2027; NFL 2026 season (incl. Jan/Feb playoffs) is 2026. */
export function currentSeason(sport: Sport, now = new Date()): number {
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  if (sport === 'nba' || sport === 'nhl') return m >= 8 ? y + 1 : y;
  return m >= 2 ? y : y - 1;
}

export interface EspnTeam extends TeamRef {
  nickname: string; // "Lakers"
  location: string;
}

interface TeamsResp {
  sports: { leagues: { teams: { team: { id: string; abbreviation: string; displayName: string; name: string; location: string } }[] }[] }[];
}

export const getTeams = memoize(async (sport: Sport): Promise<EspnTeam[]> => {
  const data = await getJson<TeamsResp>(`${SITE}/${PATH[sport]}/teams?limit=50`, { revalidate: 86400 });
  return data.sports[0].leagues[0].teams.map(({ team }) => ({
    espnId: team.id,
    name: team.displayName,
    abbr: team.abbreviation,
    nickname: team.name,
    location: team.location,
  }));
});

/** Matches a sportsbook team name ("Los Angeles Clippers") to an ESPN team ("LA Clippers"). */
export function matchTeam(teams: EspnTeam[], name: string): EspnTeam | undefined {
  // Accents differ between sources ("Montréal Canadiens" vs "Montreal Canadiens").
  const fold = (x: string) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const n = fold(name);
  return (
    teams.find((t) => fold(t.name) === n) ??
    teams.find((t) => n.endsWith(` ${fold(t.nickname)}`)) ??
    teams.find((t) => n.includes(fold(t.nickname)))
  );
}

type Score = { value?: number; displayValue?: string } | string | undefined;
function scoreOf(s: Score): number {
  if (s === undefined) return NaN;
  if (typeof s === 'string') return parseFloat(s);
  return s.value ?? parseFloat(s.displayValue ?? '');
}

interface Competitor {
  homeAway: 'home' | 'away';
  team: { id: string; abbreviation: string; displayName: string };
  score?: Score;
}
interface EspnEvent {
  id: string;
  date: string;
  season?: { year: number };
  competitions: {
    competitors: Competitor[];
    status?: { type: { completed: boolean; state?: string } };
    venue?: { fullName?: string; indoor?: boolean };
  }[];
  status?: { type: { completed: boolean; state?: string } };
}

export interface TeamGame {
  eventId: string;
  date: string;
  season: number;
  home: boolean;
  teamPoints: number;
  oppPoints: number;
  oppId: string;
  oppName: string;
  oppAbbr: string;
}

export const getTeamGames = memoize(async (sport: Sport, teamId: string, season: number): Promise<TeamGame[]> => {
  const isCurrent = season === currentSeason(sport);
  const data = await getJson<{ events?: EspnEvent[] }>(
    `${SITE}/${PATH[sport]}/teams/${teamId}/schedule?season=${season}`,
    { revalidate: isCurrent ? undefined : 86400 },
  );
  const games: TeamGame[] = [];
  for (const ev of data.events ?? []) {
    const comp = ev.competitions?.[0];
    const status = comp?.status ?? ev.status;
    if (!comp || !status?.type?.completed) continue;
    const me = comp.competitors.find((c) => c.team.id === teamId);
    const opp = comp.competitors.find((c) => c.team.id !== teamId);
    if (!me || !opp) continue;
    const tp = scoreOf(me.score);
    const op = scoreOf(opp.score);
    if (!Number.isFinite(tp) || !Number.isFinite(op)) continue;
    games.push({
      eventId: ev.id,
      date: ev.date,
      season: ev.season?.year ?? season,
      home: me.homeAway === 'home',
      teamPoints: tp,
      oppPoints: op,
      oppId: opp.team.id,
      oppName: opp.team.displayName,
      oppAbbr: opp.team.abbreviation,
    });
  }
  return games.sort((a, b) => b.date.localeCompare(a.date));
});

/** Completed games for this season and last season, newest first. */
export async function getTwoSeasonGames(sport: Sport, teamId: string): Promise<TeamGame[]> {
  const s = currentSeason(sport);
  const [cur, prev] = await Promise.all([
    getTeamGames(sport, teamId, s),
    getTeamGames(sport, teamId, s - 1).catch(() => [] as TeamGame[]),
  ]);
  return [...cur, ...prev].sort((a, b) => b.date.localeCompare(a.date));
}

export interface RosterPlayer {
  id: string;
  name: string;
  position?: string;
  teamId: string;
}

interface RosterAthlete {
  id: string;
  displayName: string;
  fullName?: string;
  position?: { abbreviation?: string };
}

export const getRoster = memoize(async (sport: Sport, teamId: string): Promise<RosterPlayer[]> => {
  const data = await getJson<{ athletes?: (RosterAthlete | { position: string; items: RosterAthlete[] })[] }>(
    `${SITE}/${PATH[sport]}/teams/${teamId}/roster`,
    { revalidate: 21600 },
  );
  const flat: RosterAthlete[] = [];
  for (const a of data.athletes ?? []) {
    if ('items' in a && Array.isArray(a.items)) flat.push(...a.items);
    else flat.push(a as RosterAthlete);
  }
  return flat.map((a) => ({ id: a.id, name: a.displayName ?? a.fullName ?? '', position: a.position?.abbreviation, teamId }));
});

export function normName(n: string): string {
  return n
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\b(jr|sr|ii|iii|iv|v)\b\.?/g, '')
    .replace(/[^a-z]/g, '');
}

export interface PlayerGame {
  eventId: string;
  date: string;
  season: number;
  home: boolean;
  oppId: string;
  oppName: string;
  oppAbbr: string;
  stats: Record<string, number>;
}

interface GamelogResp {
  names?: string[];
  events?: Record<
    string,
    { gameDate: string; atVs?: string; opponent?: { id: string; displayName: string; abbreviation: string } }
  >;
  seasonTypes?: { displayName?: string; categories?: { events?: { eventId: string; stats: string[] }[] }[] }[];
}

function parseStat(raw: string | undefined, name: string): Record<string, number> {
  const out: Record<string, number> = {};
  if (raw === undefined) return out;
  if (name.includes('-')) {
    // "fieldGoalsMade-fieldGoalsAttempted" => "9-18"
    const [a, b] = name.split('-');
    const [x, y] = raw.split('-').map((v) => parseFloat(v));
    out[a] = Number.isFinite(x) ? x : 0;
    out[b] = Number.isFinite(y) ? y : 0;
  } else if (/^\d+:\d{2}$/.test(raw)) {
    // Time on ice "19:56" => 19.93 minutes
    const [m, s] = raw.split(':').map(Number);
    out[name] = m + s / 60;
  } else {
    const v = parseFloat(raw);
    out[name] = Number.isFinite(v) ? v : 0;
  }
  return out;
}

export const getPlayerGames = memoize(async (sport: Sport, athleteId: string, season: number): Promise<PlayerGame[]> => {
  const isCurrent = season === currentSeason(sport);
  const data = await getJson<GamelogResp>(
    `${WEB}/${PATH[sport]}/athletes/${athleteId}/gamelog?season=${season}`,
    { revalidate: isCurrent ? undefined : 86400 },
  );
  const names = data.names ?? [];
  const games: PlayerGame[] = [];
  const seen = new Set<string>();
  for (const st of data.seasonTypes ?? []) {
    if ((st.displayName ?? '').toLowerCase().includes('preseason')) continue;
    for (const cat of st.categories ?? []) {
      for (const ev of cat.events ?? []) {
        if (seen.has(ev.eventId)) continue;
        const meta = data.events?.[ev.eventId];
        if (!meta) continue;
        seen.add(ev.eventId);
        const stats: Record<string, number> = {};
        names.forEach((n, i) => Object.assign(stats, parseStat(ev.stats[i], n)));
        // Hockey time on ice, whatever ESPN names it.
        const toiKey = names.find((n) => /timeonice/i.test(n));
        if (toiKey && stats[toiKey] !== undefined) stats.toi = stats[toiKey];
        games.push({
          eventId: ev.eventId,
          date: meta.gameDate,
          season,
          home: meta.atVs !== '@',
          oppId: meta.opponent?.id ?? '',
          oppName: meta.opponent?.displayName ?? '',
          oppAbbr: meta.opponent?.abbreviation ?? '',
          stats,
        });
      }
    }
  }
  return games.sort((a, b) => b.date.localeCompare(a.date));
});

export async function getTwoSeasonPlayerGames(sport: Sport, athleteId: string): Promise<PlayerGame[]> {
  const s = currentSeason(sport);
  const [cur, prev] = await Promise.all([
    getPlayerGames(sport, athleteId, s).catch(() => [] as PlayerGame[]),
    getPlayerGames(sport, athleteId, s - 1).catch(() => [] as PlayerGame[]),
  ]);
  return [...cur, ...prev].sort((a, b) => b.date.localeCompare(a.date));
}

/**
 * The opportunity behind a stat in one game: minutes (NBA), time on ice (NHL), targets, carries or pass
 * attempts (NFL). Undefined when the stat has no volume driver.
 */
export function volumeFromRow(sport: Sport, statKey: string, s: Record<string, number>): number | undefined {
  if (sport === 'nba') return s.minutes;
  if (sport === 'nhl') return statKey === 'saves' ? undefined : s.toi;
  if (sport === 'nfl') {
    if (['receptions', 'reception_yds', 'reception_longest'].includes(statKey)) return s.receivingTargets;
    if (['rush_yds', 'rush_longest'].includes(statKey)) return s.rushingAttempts;
    if (statKey === 'rush_reception_yds') {
      const v = (s.receivingTargets ?? 0) + (s.rushingAttempts ?? 0);
      return s.receivingTargets === undefined && s.rushingAttempts === undefined ? undefined : v;
    }
    if (['pass_yds', 'pass_tds', 'pass_completions'].includes(statKey)) return s.passingAttempts;
  }
  return undefined;
}

/** Extracts the value of one engine stat from a game-log row. Undefined if the row can't produce it. */
export function statFromRow(statKey: string, s: Record<string, number>): number | undefined {
  const g = (k: string) => s[k];
  const z = (k: string) => s[k] ?? 0;
  switch (statKey) {
    case 'points':
      // NHL box scores list goals and assists but not always points.
      return g('points') ?? (s.goals !== undefined || s.assists !== undefined ? z('goals') + z('assists') : undefined);
    case 'goals':
      return g('goals');
    case 'shots_on_goal':
      return g('shotsTotal') ?? g('shots') ?? g('shotsOnGoal');
    case 'blocked_shots':
      return g('blockedShots') ?? g('shotsBlocked');
    case 'saves':
      return g('saves');
    case 'pp_points':
      return g('powerPlayPoints') ?? (s.powerPlayGoals !== undefined || s.powerPlayAssists !== undefined ? z('powerPlayGoals') + z('powerPlayAssists') : undefined);
    case 'rebounds':
      return g('totalRebounds');
    case 'assists':
      return g('assists');
    case 'threes':
      return g('threePointFieldGoalsMade');
    case 'blocks':
      return g('blocks');
    case 'steals':
      return g('steals');
    case 'turnovers':
      return g('turnovers');
    case 'pra':
      return s.points === undefined ? undefined : z('points') + z('totalRebounds') + z('assists');
    case 'pr':
      return s.points === undefined ? undefined : z('points') + z('totalRebounds');
    case 'pa':
      return s.points === undefined ? undefined : z('points') + z('assists');
    case 'ra':
      return s.totalRebounds === undefined ? undefined : z('totalRebounds') + z('assists');
    case 'pass_yds':
      return g('passingYards');
    case 'pass_tds':
      return g('passingTouchdowns');
    case 'pass_completions':
      return g('completions');
    case 'pass_attempts':
      return g('passingAttempts');
    case 'pass_interceptions':
      return g('interceptions');
    case 'pass_longest':
      return g('longPassing');
    case 'rush_yds':
      return g('rushingYards');
    case 'rush_attempts':
      return g('rushingAttempts');
    case 'rush_longest':
      return g('longRushing');
    case 'receptions':
      return g('receptions');
    case 'reception_yds':
      return g('receivingYards');
    case 'reception_longest':
      return g('longReception');
    case 'rush_reception_yds':
      return s.rushingYards === undefined && s.receivingYards === undefined
        ? undefined
        : z('rushingYards') + z('receivingYards');
    case 'pass_rush_yds':
      return s.passingYards === undefined ? undefined : z('passingYards') + z('rushingYards');
    case 'anytime_td':
      return s.rushingTouchdowns === undefined && s.receivingTouchdowns === undefined
        ? undefined
        : z('rushingTouchdowns') + z('receivingTouchdowns');
    default:
      return undefined;
  }
}

interface InjuriesResp {
  injuries?: {
    id: string;
    displayName: string;
    injuries?: {
      status: string;
      shortComment?: string;
      athlete?: { displayName: string; team?: { id: string }; links?: { href: string }[]; position?: { abbreviation?: string } };
    }[];
  }[];
}

export interface Injury extends InjuryNote {
  athleteId?: string;
  position?: string;
}

export const getInjuries = memoize(async (sport: Sport): Promise<Injury[]> => {
  const data = await getJson<InjuriesResp>(`${SITE}/${PATH[sport]}/injuries`);
  const out: Injury[] = [];
  for (const team of data.injuries ?? []) {
    for (const inj of team.injuries ?? []) {
      if (!inj.athlete) continue;
      const href = inj.athlete.links?.find((l) => /\/id\/\d+/.test(l.href))?.href;
      out.push({
        player: inj.athlete.displayName,
        teamId: inj.athlete.team?.id ?? team.id,
        status: inj.status,
        detail: inj.shortComment,
        athleteId: href?.match(/\/id\/(\d+)/)?.[1],
        position: inj.athlete.position?.abbreviation,
      });
    }
  }
  return out;
});

export interface ScoreboardGame {
  eventId: string;
  date: string;
  completed: boolean;
  state: string;
  home: { id: string; name: string; score: number };
  away: { id: string; name: string; score: number };
  /** Where it's played (neutral sites differ from the home team's stadium). */
  venue?: { name?: string; indoor?: boolean };
}

/** Scoreboard for one date (YYYYMMDD, US Eastern day). */
export async function getScoreboard(sport: Sport, yyyymmdd: string): Promise<ScoreboardGame[]> {
  const data = await getJson<{ events?: EspnEvent[] }>(
    `${SITE}/${PATH[sport]}/scoreboard?dates=${yyyymmdd}&limit=100`,
  );
  const out: ScoreboardGame[] = [];
  for (const ev of data.events ?? []) {
    const comp = ev.competitions?.[0];
    if (!comp) continue;
    const h = comp.competitors.find((c) => c.homeAway === 'home');
    const a = comp.competitors.find((c) => c.homeAway === 'away');
    if (!h || !a) continue;
    const status = comp.status ?? ev.status;
    out.push({
      eventId: ev.id,
      date: ev.date,
      completed: !!status?.type?.completed,
      state: status?.type?.state ?? '',
      home: { id: h.team.id, name: h.team.displayName, score: scoreOf(h.score) },
      away: { id: a.team.id, name: a.team.displayName, score: scoreOf(a.score) },
      venue: comp.venue ? { name: comp.venue.fullName, indoor: comp.venue.indoor } : undefined,
    });
  }
  return out;
}
