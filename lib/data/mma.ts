// UFC / MMA data: fight cards and fighter histories from ESPN, fight odds from The Odds API.
import type { FightMethod, FightRecord, MmaFighter, PastFight } from '../engine/mma';
import type { OutcomePrice } from '../engine/types';
import { getJson, mapLimit, memoize } from './http';
import { lastQuotaUpdate } from './oddsapi';

const SITE = 'https://site.api.espn.com/apis/site/v2/sports/mma';
const CORE = 'https://sports.core.api.espn.com/v2/sports/mma';
const ODDS = 'https://api.the-odds-api.com/v4/sports/mma_mixed_martial_arts/odds';
/** Promotions ESPN publishes full cards and results for. */
export const MMA_LEAGUES = ['ufc', 'pfl'];
const DEFAULT_BOOKS = 'draftkings,fanduel,betmgm,fanatics,hardrockbet,hardrockbet_fl';

/** One scheduled (or finished) bout on an ESPN card. */
export interface EspnBout {
  league: string;
  eventId: string;
  competitionId: string;
  eventName: string;
  date: string;
  weightClass?: string;
  rounds: number;
  state: 'pre' | 'in' | 'post';
  fighters: { id: string; name: string; record?: string; winner?: boolean }[];
}

/** ESPN's own id for a bout, stored on legs so the grader can find the result: league:event:competition. */
export const boutRef = (b: Pick<EspnBout, 'league' | 'eventId' | 'competitionId'>) => `${b.league}:${b.eventId}:${b.competitionId}`;

const https = (u: string) => u.replace(/^http:/, 'https:');

interface SiteBoard {
  events?: {
    id: string;
    name: string;
    date: string;
    competitions?: {
      id: string;
      date?: string;
      type?: { abbreviation?: string; text?: string };
      format?: { regulation?: { periods?: number } };
      status?: { type?: { state?: string } };
      competitors?: { id: string; order?: number; winner?: boolean; athlete?: { displayName?: string; fullName?: string }; records?: { summary?: string }[] }[];
    }[];
  }[];
}

/** Every bout ESPN lists for a promotion between two dates (YYYYMMDD). */
export const getMmaCards = memoize(async (league: string, from: string, to: string): Promise<EspnBout[]> => {
  const data = await getJson<SiteBoard>(`${SITE}/${league}/scoreboard?dates=${from}-${to}&limit=100`, { revalidate: 900, timeoutMs: 12000 });
  const bouts: EspnBout[] = [];
  for (const ev of data.events ?? []) {
    for (const c of ev.competitions ?? []) {
      const fighters = (c.competitors ?? [])
        .slice()
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
        .map((f) => ({ id: String(f.id), name: f.athlete?.displayName ?? f.athlete?.fullName ?? '', record: f.records?.[0]?.summary, winner: f.winner }));
      if (fighters.length !== 2 || fighters.some((f) => !f.name)) continue;
      const state = c.status?.type?.state;
      bouts.push({
        league,
        eventId: String(ev.id),
        competitionId: String(c.id),
        eventName: ev.name,
        date: c.date ?? ev.date,
        weightClass: c.type?.abbreviation ?? c.type?.text,
        rounds: c.format?.regulation?.periods ?? 3,
        state: state === 'in' || state === 'post' ? state : 'pre',
        fighters,
      });
    }
  }
  return bouts;
});

interface CoreRecord {
  items?: { name?: string; summary?: string; stats?: { name: string; value: number }[] }[];
}

/** Career record with how the wins and losses came (KO/TKO, submission, decision). */
export const getFighterRecord = memoize(async (athleteId: string): Promise<FightRecord | undefined> => {
  const data = await getJson<CoreRecord>(`${CORE}/athletes/${athleteId}/records`, { revalidate: 3600, timeoutMs: 10000 });
  const item = data.items?.find((i) => i.name === 'overall') ?? data.items?.[0];
  if (!item?.stats) return undefined;
  const v = (k: string) => item.stats!.find((s) => s.name === k)?.value ?? 0;
  const wins = v('wins');
  const losses = v('losses');
  const tkos = v('tkos');
  const subs = v('submissions');
  const tkoLosses = v('tkoLosses');
  const subLosses = v('submissionLosses');
  return {
    wins,
    losses,
    draws: v('draws'),
    tkos,
    subs,
    decs: Math.max(0, wins - tkos - subs),
    tkoLosses,
    subLosses,
    decLosses: Math.max(0, losses - tkoLosses - subLosses),
  };
});

interface CoreEventLog {
  events?: { items?: { competition?: { $ref: string }; played?: boolean }[] };
}
interface CoreCompetition {
  id: string;
  date: string;
  format?: { regulation?: { periods?: number; clock?: number } };
  competitors?: { id: string; winner?: boolean }[];
  status?: { $ref: string };
}
interface CoreStatus {
  clock?: number;
  period?: number;
  type?: { completed?: boolean; state?: string };
  result?: { name?: string; displayName?: string; description?: string };
}

/** Maps ESPN's result text to a method. */
export function methodOf(result?: { name?: string; displayName?: string }): FightMethod {
  const t = `${result?.name ?? ''} ${result?.displayName ?? ''}`.toLowerCase();
  if (/no contest|overturn|disqual|\bdq\b|\bnc\b/.test(t)) return 'other';
  if (/draw/.test(t)) return 'draw';
  if (/sub/.test(t)) return 'sub';
  if (/ko|tko|stoppage|doctor|retire|corner/.test(t)) return 'ko';
  if (/dec/.test(t)) return 'dec';
  return 'other';
}

/** A finished bout's result from ESPN: winner, method and when it ended. */
export interface BoutResult {
  completed: boolean;
  winnerId?: string;
  method: FightMethod;
  /** Rounds completed, e.g. 2.9 for a finish at 4:29 of round 3; the scheduled rounds for a decision. */
  duration: number;
  scheduledRounds: number;
  fighterIds: string[];
  date: string;
}

async function readBout(competitionRef: string): Promise<BoutResult | undefined> {
  const c = await getJson<CoreCompetition>(https(competitionRef), { revalidate: 3600, timeoutMs: 10000 });
  if (!c.status?.$ref) return undefined;
  const s = await getJson<CoreStatus>(https(c.status.$ref), { revalidate: 600, timeoutMs: 10000 });
  const scheduledRounds = c.format?.regulation?.periods ?? 3;
  const roundLen = c.format?.regulation?.clock ?? 300;
  const method = methodOf(s.result);
  const period = s.period ?? scheduledRounds;
  const duration = method === 'dec' || method === 'draw' ? scheduledRounds : Math.max(0, period - 1 + Math.min(roundLen, s.clock ?? roundLen) / roundLen);
  return {
    completed: !!s.type?.completed,
    winnerId: c.competitors?.find((x) => x.winner)?.id,
    method,
    duration: Math.round(duration * 100) / 100,
    scheduledRounds,
    fighterIds: (c.competitors ?? []).map((x) => String(x.id)),
    date: c.date,
  };
}

/** Result of one bout by its stored ref (league:event:competition). */
export async function getBoutResult(ref: string): Promise<BoutResult | undefined> {
  const [league, eventId, competitionId] = ref.split(':');
  if (!league || !eventId || !competitionId) return undefined;
  return readBout(`${CORE}/leagues/${league}/events/${eventId}/competitions/${competitionId}`);
}

/** A fighter's most recent finished fights, newest first. */
export const getFightHistory = memoize(async (athleteId: string, max?: number): Promise<PastFight[]> => {
  const limit = max ?? 8;
  const log = await getJson<CoreEventLog>(`${CORE}/athletes/${athleteId}/eventlog?limit=50`, { revalidate: 3600, timeoutMs: 10000 });
  const refs = (log.events?.items ?? []).filter((i) => i.played !== false && i.competition?.$ref).map((i) => i.competition!.$ref);
  const bouts = await mapLimit(refs.slice(0, limit + 2), 4, (r) => readBout(r));
  const fights: PastFight[] = [];
  for (const b of bouts) {
    if (!b || !b.completed || !b.fighterIds.includes(athleteId)) continue;
    const opponentId = b.fighterIds.find((id) => id !== athleteId) ?? '';
    const result: PastFight['result'] = b.method === 'other' ? 'NC' : b.method === 'draw' ? 'D' : b.winnerId === athleteId ? 'W' : b.winnerId ? 'L' : 'NC';
    fights.push({ date: b.date, opponentId, result, method: b.method, duration: b.duration, scheduledRounds: b.scheduledRounds });
  }
  return fights.sort((a, b) => b.date.localeCompare(a.date)).slice(0, limit);
});

/** Everything the model needs about one fighter. */
export async function getFighter(id: string, name: string): Promise<MmaFighter> {
  const [record, history] = await Promise.all([getFighterRecord(id).catch(() => undefined), getFightHistory(id).catch(() => [] as PastFight[])]);
  return { id, name, record, history };
}

// --- odds

interface OddsFight {
  id: string;
  commence_time: string;
  home_team: string;
  away_team: string;
  bookmakers?: { key: string; title: string; markets?: { key: string; outcomes?: { name: string; price: number; point?: number }[] }[] }[];
}

/** One fight's prices: fight winner by fighter name, and total rounds by line. */
export interface FightOdds {
  id: string;
  commenceTime: string;
  home: string;
  away: string;
  ml: Record<string, OutcomePrice[]>;
  rounds: { side: 'Over' | 'Under'; point: number; prices: OutcomePrice[] }[];
  bookTitles: Record<string, string>;
}

/**
 * Every upcoming fight with fight-winner and total-rounds prices, in one request.
 * Costs 2 credits (2 markets x 1 region) however many fights are listed.
 */
export async function getFightOdds(): Promise<FightOdds[]> {
  const k = process.env.ODDS_API_KEY;
  if (!k) throw new Error('ODDS_API_KEY is not set');
  const books = process.env.ODDS_BOOKMAKERS || DEFAULT_BOOKS;
  const url = `${ODDS}?apiKey=${k}&bookmakers=${books}&markets=h2h,totals&oddsFormat=american&dateFormat=iso`;
  const data = await getJson<OddsFight[]>(url, { onResponse: lastQuotaUpdate, timeoutMs: 30000 });
  return data.map(parseFightOdds);
}

export function parseFightOdds(f: OddsFight): FightOdds {
  const ml: Record<string, OutcomePrice[]> = { [f.home_team]: [], [f.away_team]: [] };
  const rounds = new Map<string, { side: 'Over' | 'Under'; point: number; prices: OutcomePrice[] }>();
  const bookTitles: Record<string, string> = {};
  for (const bm of f.bookmakers ?? []) {
    bookTitles[bm.key] = bm.title;
    for (const m of bm.markets ?? []) {
      const outs = m.outcomes ?? [];
      if (m.key === 'h2h') {
        for (const o of outs) {
          const other = outs.find((x) => x.name !== o.name);
          if (!ml[o.name] || !Number.isFinite(o.price)) continue;
          ml[o.name].push({ book: bm.key, price: o.price, opposingPrice: other?.price });
        }
      } else if (m.key === 'totals') {
        for (const o of outs) {
          if ((o.name !== 'Over' && o.name !== 'Under') || o.point === undefined) continue;
          const other = outs.find((x) => x.name !== o.name && x.point === o.point);
          const key = `${o.name}|${o.point}`;
          if (!rounds.has(key)) rounds.set(key, { side: o.name, point: o.point, prices: [] });
          rounds.get(key)!.prices.push({ book: bm.key, price: o.price, opposingPrice: other?.price });
        }
      }
    }
  }
  return { id: f.id, commenceTime: f.commence_time, home: f.home_team, away: f.away_team, ml, rounds: [...rounds.values()], bookTitles };
}

/** Name match that survives accents, punctuation, middle names and "Jr." */
export function sameFighter(a: string, b: string): boolean {
  const norm = (s: string) =>
    s
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/\b(jr|sr|ii|iii)\b\.?/g, '')
      .replace(/[^a-z ]/g, ' ')
      .split(/\s+/)
      .filter(Boolean);
  const x = norm(a);
  const y = norm(b);
  if (!x.length || !y.length) return false;
  if (x.join(' ') === y.join(' ')) return true;
  // Same last name and same first initial ("Alex Pereira" / "Alex Poatan Pereira").
  return x[x.length - 1] === y[y.length - 1] && x[0][0] === y[0][0];
}

/** The ESPN bout for a fight on the odds board: same two fighters, within a few days. */
export function matchBout(f: FightOdds, bouts: EspnBout[]): { bout: EspnBout; homeIdx: 0 | 1 } | undefined {
  const t = new Date(f.commenceTime).getTime();
  for (const bout of bouts) {
    if (Math.abs(new Date(bout.date).getTime() - t) > 3 * 86400e3) continue;
    const [x, y] = bout.fighters;
    if (sameFighter(f.home, x.name) && sameFighter(f.away, y.name)) return { bout, homeIdx: 0 };
    if (sameFighter(f.home, y.name) && sameFighter(f.away, x.name)) return { bout, homeIdx: 1 };
  }
  return undefined;
}
