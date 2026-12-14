// Daily run for one sport: today's games (ESPN) -> odds (free or paid) -> 2-season context ->
// book-priced + model-priced lines -> scored legs -> tickets -> DB.
import type { CandidateLeg, MarketLine, Sport, TeamRef } from '../engine/types';
import { buildCandidates, subjectKey } from '../engine/candidates';
import { buildAllTickets } from '../engine/tiers';
import { trimPool } from '../engine/pool';
import { modelLadder } from '../engine/ladders';
import { getEvents, getEventOdds, lastQuota, parseEventOdds, type OddsEvent } from '../data/oddsapi';
import {
  currentSeason,
  getInjuries,
  getPlayerGames,
  getRoster,
  getScoreboard,
  getTeams,
  matchTeam,
  statFromRow,
  type Injury,
  type ScoreboardGame,
} from '../data/espn';
import { marketsFor } from '../data/markets';
import { mapLimit } from '../data/http';
import { mean } from '../engine/math';
import { buildEventContexts } from './context';
import { narrateTickets } from './narrate';
import { saveSlate, setState } from '../db';
import { etCompact, etDate } from '../time';
import { nflGameWeather, weatherImpact } from '../data/weather';

/**
 * off  = no odds key: every line is model-priced from free ESPN data ($0).
 * free = The Odds API free plan: real prices only for the core NBA alt totals, kept under 500 credits/month.
 * paid = full main + alt lines and player props for both sports.
 */
export type OddsMode = 'off' | 'free' | 'paid';

/** The stored pool feeds Build and the streak board; keep it a sensible size (best legs first). */
const MAX_POOL_LEGS = Number(process.env.MAX_POOL_LEGS ?? 4000);
function capPool(legs: CandidateLeg[]): CandidateLeg[] {
  if (legs.length <= MAX_POOL_LEGS) return legs;
  const rank = (l: CandidateLeg) => (l.lineType === 'main' ? 1 : 0) + (l.edge > 0 ? 1 : 0) + Math.min(l.streak, 10) / 10 + l.modelProb;
  return [...legs].sort((a, b) => rank(b) - rank(a)).slice(0, MAX_POOL_LEGS);
}
export function oddsMode(): OddsMode {
  if (!process.env.ODDS_API_KEY) return 'off';
  return process.env.ODDS_MODE === 'paid' ? 'paid' : 'free';
}

const FREE_MARKETS: Record<Sport, string[]> = {
  nba: ['alternate_team_totals', 'alternate_totals'], // the core study: alt team totals + alt game totals
  nfl: [],
  nhl: [],
  mma: [],
};
const FREE_MONTHLY_CREDITS = Number(process.env.ODDS_FREE_CREDITS ?? 500);
const PAID_RUN_CAP = Number(process.env.ODDS_RUN_CAP ?? 700);
const PAID_RESERVE = Number(process.env.ODDS_RESERVE ?? 300);

const NBA_PROP_STATS = ['points', 'rebounds', 'assists', 'threes', 'pra', 'blocks', 'steals'];
const NFL_PROP_STATS: Record<string, string[]> = {
  QB: ['pass_yds', 'pass_tds', 'pass_completions'],
  RB: ['rush_yds', 'rush_reception_yds', 'anytime_td'],
  WR: ['reception_yds', 'receptions', 'anytime_td'],
  TE: ['reception_yds', 'receptions'],
};
const OUT = /out|doubtful|injured reserve|suspension/i;

export interface GenerateResult {
  sport: Sport;
  slateDate: string;
  mode: OddsMode;
  events: number;
  analysed: number;
  legs: number;
  tickets: number;
  creditsUsed: number;
  kept?: boolean;
  quotaRemaining?: string;
  errors: string[];
}

function keepInPool(l: CandidateLeg): boolean {
  return l.price >= -2500 && l.price <= 2500 && l.edge > -0.15 && l.modelProb >= 0.05;
}

/** Without a props feed, pick the players worth studying from the roster and their recent role. */
async function pickPlayers(sport: Sport, team: TeamRef, injuries: Injury[]): Promise<{ name: string; stats: string[] }[]> {
  const season = currentSeason(sport);
  const roster = (await getRoster(sport, team.espnId).catch(() => [])).filter(
    (p) => !injuries.some((i) => i.player === p.name && OUT.test(i.status)) && (sport === 'nba' || (p.position && NFL_PROP_STATS[p.position])),
  );
  // Hockey props come from the books' feed; without it the app studies team and game lines only.
  if (sport === 'nhl') return [];
  const logs = await mapLimit(roster, 8, (p) => getPlayerGames(sport, p.id, season));
  const rows = roster
    .map((p, i) => ({ p, games: (logs[i] ?? []).slice(0, 10) }))
    .filter((r) => r.games.length >= 3);
  const avg = (games: { stats: Record<string, number> }[], k: string) => mean(games.map((g) => statFromRow(k, g.stats) ?? g.stats[k] ?? 0));

  if (sport === 'nba') {
    return rows
      .map((r) => ({ name: r.p.name, mins: avg(r.games, 'minutes') }))
      .filter((r) => r.mins >= 20)
      .sort((a, b) => b.mins - a.mins)
      .slice(0, 7)
      .map((r) => ({ name: r.name, stats: NBA_PROP_STATS }));
  }
  const top = (pos: string, key: string, n: number) =>
    rows
      .filter((r) => r.p.position === pos)
      .map((r) => ({ name: r.p.name, v: avg(r.games, key) }))
      .sort((a, b) => b.v - a.v)
      .slice(0, n)
      .filter((r) => r.v > 0)
      .map((r) => ({ name: r.name, stats: NFL_PROP_STATS[pos] }));
  return [...top('QB', 'pass_attempts', 1), ...top('RB', 'rush_attempts', 2), ...top('WR', 'receptions', 3), ...top('TE', 'receptions', 1)];
}

export async function generateSlate(sport: Sport): Promise<GenerateResult> {
  const now = new Date();
  const errors: string[] = [];
  const weatherLog: string[] = [];
  const mode = oddsMode();

  // The slate is one US Eastern calendar day: today's games that haven't started, or, once
  // they all have (e.g. a late-night run), tomorrow's full slate.
  const teams = await getTeams(sport);
  const upcoming = async (d: Date) =>
    (await getScoreboard(sport, etCompact(d)).catch(() => [] as ScoreboardGame[])).filter(
      (g) => g.state === 'pre' && new Date(g.date).getTime() > now.getTime(),
    );
  let slateDay = now;
  let games = await upcoming(now);
  if (!games.length) {
    slateDay = new Date(now.getTime() + 24 * 3600e3);
    games = await upcoming(slateDay);
  }
  const slateDate = etDate(slateDay);
  if (!games.length) {
    return { sport, slateDate, mode, events: 0, analysed: 0, legs: 0, tickets: 0, creditsUsed: 0, errors };
  }
  const to = new Date(Math.max(...games.map((g) => new Date(g.date).getTime())) + 3600e3);

  const markets = mode === 'paid' ? marketsFor(sport) : mode === 'free' ? FREE_MARKETS[sport] : [];
  const oddsEvents: OddsEvent[] =
    markets.length > 0 ? await getEvents(sport, now.toISOString(), to.toISOString()).catch((e) => (errors.push(`odds events: ${e.message}`), [])) : [];
  const injuries = await getInjuries(sport).catch(() => [] as Injury[]);

  // Spread the monthly credits across the month and stop before running out.
  // Free: ~17/run. Paid (20K plan): up to ~700/run, which covers a full NBA night or NFL Sunday,
  // and always leaves a reserve so a burst of manual runs can't drain the plan.
  const dailyCap = mode === 'free' ? Math.ceil(FREE_MONTHLY_CREDITS / 30) + 4 : PAID_RUN_CAP;
  const reserve = mode === 'paid' ? PAID_RESERVE : 0;
  let creditsUsed = 0;
  const canSpend = (n: number) => {
    if (creditsUsed + n > dailyCap) return false;
    const remaining = Number(lastQuota.remaining ?? NaN);
    return !Number.isFinite(remaining) || remaining - n >= reserve;
  };

  const pool: CandidateLeg[] = [];
  const notes: string[] = [];
  let analysed = 0;

  await mapLimit(games, 3, async (g) => {
    try {
      const home = teams.find((t) => t.espnId === g.home.id);
      const away = teams.find((t) => t.espnId === g.away.id);
      if (!home || !away) return;
      const homeRef: TeamRef = { espnId: home.espnId, name: home.name, abbr: home.abbr };
      const awayRef: TeamRef = { espnId: away.espnId, name: away.name, abbr: away.abbr };

      // 1. Real sportsbook lines, if the plan allows.
      const ev = oddsEvents.find(
        (e) => matchTeam(teams, e.home_team)?.espnId === home.espnId && matchTeam(teams, e.away_team)?.espnId === away.espnId,
      );
      let bookLines: MarketLine[] = [];
      let bookTitles: Record<string, string> = {};
      if (ev && markets.length && canSpend(markets.length)) {
        const odds = await getEventOdds(sport, ev.id, markets);
        creditsUsed += markets.length;
        const parsed = parseEventOdds(sport, odds, { [ev.home_team]: home.name, [ev.away_team]: away.name });
        bookLines = parsed.lines;
        bookTitles = parsed.bookTitles;
      }

      // 2. Players to study: from posted props, or picked from rosters when there's no props feed.
      const propPlayers = new Set(bookLines.filter((l) => l.subjectType === 'player').map((l) => l.subjectName));
      const picked =
        propPlayers.size >= 4
          ? []
          : [...(await pickPlayers(sport, homeRef, injuries)), ...(await pickPlayers(sport, awayRef, injuries))];
      const probes: MarketLine[] = picked.flatMap((p) =>
        p.stats.map((statKey) => ({ marketKey: 'probe', subjectType: 'player' as const, subjectName: p.name, statKey, side: 'Over' as const, point: 0, prices: [] })),
      );

      // 3. Two seasons of context for every subject (plus stadium weather for outdoor NFL games).
      const weatherAt = sport === 'nfl' ? await nflGameWeather(homeRef.abbr, g.date, g.venue).catch(() => undefined) : undefined;
      const weather = weatherAt ? weatherImpact(weatherAt.weather) : undefined;
      if (weatherAt) weatherLog.push(`${awayRef.abbr} @ ${homeRef.abbr}: ${Math.round(weatherAt.weather.wind)} mph, ${Math.round(weatherAt.weather.temp)}°F, ${weatherAt.weather.precip} in`);
      const ctx = await buildEventContexts({ sport, home: homeRef, away: awayRef, commenceTime: g.date, lines: [...bookLines, ...probes], injuries, weather });

      // 4. Model ladders for every subject/stat without a real price.
      const priced = new Set(bookLines.map((l) => subjectKey(l.subjectType, l.subjectName, l.statKey)));
      const subjects: { type: 'team' | 'game' | 'player'; name: string; stat: string }[] = [
        { type: 'team', name: home.name, stat: 'team_points' },
        { type: 'team', name: away.name, stat: 'team_points' },
        { type: 'team', name: home.name, stat: 'margin' },
        { type: 'team', name: away.name, stat: 'margin' },
        { type: 'game', name: 'Game', stat: 'game_points' },
        ...picked.flatMap((p) => p.stats.map((stat) => ({ type: 'player' as const, name: p.name, stat }))),
      ];
      const modelLines: MarketLine[] = [];
      for (const s of subjects) {
        const key = subjectKey(s.type, s.name, s.stat);
        if (priced.has(key)) continue;
        const c = ctx.contexts.get(key);
        if (!c) continue;
        const values = [...c.history, ...(c.secondaryHistory ?? [])]
          .sort((a, b) => b.date.localeCompare(a.date))
          .map((h) => h.value);
        modelLines.push(...modelLadder(s.type, s.name, s.stat, values, sport));
      }

      const legs = buildCandidates({
        sport,
        oddsEventId: ev?.id ?? `espn-${g.eventId}`,
        espnEventId: g.eventId,
        commenceTime: g.date,
        homeTeam: homeRef,
        awayTeam: awayRef,
        lines: [...bookLines, ...modelLines],
        contexts: ctx.contexts,
        subjectIds: ctx.subjectIds,
        bookTitles,
      });
      pool.push(...legs.filter(keepInPool));
      notes.push(...ctx.gameNotes.map((n) => `${awayRef.abbr} @ ${homeRef.abbr}: ${n}`));
      analysed++;
    } catch (e) {
      errors.push(`${g.away.name} @ ${g.home.name}: ${e instanceof Error ? e.message : String(e)}`);
    }
  });

  const tickets = buildAllTickets(sport, pool);
  const summaries = await narrateTickets(tickets).catch((e) => {
    errors.push(`narrate: ${e instanceof Error ? e.message : e}`);
    return new Map<string, string>();
  });
  const stored = capPool(trimPool(pool));
  const poolKB = Math.round(JSON.stringify(stored).length / 1024);
  const { saved, kept, poolError } = await saveSlate(sport, slateDate, stored, tickets, summaries, notes, games.length, pool);
  if (poolError) errors.push(`pool not saved (${stored.length} legs, ${poolKB} KB): ${poolError}`);
  await setState(`last_generate_${sport}`, {
    at: new Date().toISOString(),
    slateDate,
    mode,
    events: games.length,
    analysed,
    legs: stored.length,
    scanned: pool.length,
    poolKB,
    tickets: saved,
    kept,
    creditsUsed,
    errors,
    quota: lastQuota,
    ...(weatherLog.length ? { weather: weatherLog } : {}),
  });

  return { sport, slateDate, mode, events: games.length, analysed, legs: stored.length, tickets: saved, creditsUsed, kept, quotaRemaining: lastQuota.remaining, errors };
}
