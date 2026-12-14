// The Odds API v4: today's events and per-event odds (main + alternate lines, player props).
import type { MarketLine, OutcomePrice, Side, Sport } from '../engine/types';
import { getJson } from './http';
import { MARKETS } from './markets';

const BASE = 'https://api.the-odds-api.com/v4';
export const SPORT_KEY: Record<Sport, string> = { nba: 'basketball_nba', nfl: 'americanfootball_nfl', nhl: 'icehockey_nhl', mma: 'mma_mixed_martial_arts' };

const DEFAULT_BOOKS = 'draftkings,fanduel,betmgm,williamhill_us,espnbet,fanatics,betrivers,hardrockbet,hardrockbet_fl,ballybet';

function key(): string {
  const k = process.env.ODDS_API_KEY;
  if (!k) throw new Error('ODDS_API_KEY is not set');
  return k;
}

export interface OddsEvent {
  id: string;
  sport_key: string;
  commence_time: string;
  home_team: string;
  away_team: string;
}

interface Outcome {
  name: string;
  description?: string;
  price: number;
  point?: number;
}
export interface EventOdds extends OddsEvent {
  bookmakers: { key: string; title: string; markets: { key: string; outcomes: Outcome[] }[] }[];
}

export let lastQuota: { remaining?: string; used?: string } = {};
export const lastQuotaUpdate = (r: Response) => {
  lastQuota = {
    remaining: r.headers.get('x-requests-remaining') ?? lastQuota.remaining,
    used: r.headers.get('x-requests-used') ?? lastQuota.used,
  };
};

/** Upcoming events in a window. Free: does not use quota. */
export async function getEvents(sport: Sport, fromIso: string, toIso: string): Promise<OddsEvent[]> {
  const strip = (s: string) => s.replace(/\.\d{3}Z$/, 'Z');
  const url =
    `${BASE}/sports/${SPORT_KEY[sport]}/events?apiKey=${key()}` +
    `&commenceTimeFrom=${strip(fromIso)}&commenceTimeTo=${strip(toIso)}`;
  return getJson<OddsEvent[]>(url, { onResponse: lastQuotaUpdate });
}

/** Odds for one event across the configured books. Costs (markets returned) credits. */
export async function getEventOdds(sport: Sport, eventId: string, markets: string[]): Promise<EventOdds> {
  const books = process.env.ODDS_BOOKMAKERS || DEFAULT_BOOKS;
  const url =
    `${BASE}/sports/${SPORT_KEY[sport]}/events/${eventId}/odds?apiKey=${key()}` +
    `&bookmakers=${books}&markets=${markets.join(',')}&oddsFormat=american&dateFormat=iso`;
  return getJson<EventOdds>(url, { onResponse: lastQuotaUpdate, timeoutMs: 30000 });
}

interface Raw {
  marketKey: string;
  statKey: string;
  subjectType: MarketLine['subjectType'];
  subject: string;
  side: Side;
  point: number;
  book: string;
  price: number;
}

/** Flattens bookmaker odds into engine MarketLines, pairing each price with its opposite side. */
export function parseEventOdds(
  sport: Sport,
  data: EventOdds,
  teamNames: Record<string, string> = {},
): { lines: MarketLine[]; bookTitles: Record<string, string> } {
  const raws: Raw[] = [];
  const bookTitles: Record<string, string> = {};
  for (const bm of data.bookmakers ?? []) {
    bookTitles[bm.key] = bm.title;
    for (const m of bm.markets ?? []) {
      const def = MARKETS[sport][m.key];
      if (!def) continue;
      for (const o of m.outcomes ?? []) {
        let subject: string;
        let side: Side;
        let point: number;
        if (def.statKey === 'margin') {
          // Spread "Team -5.5" => team margin > 5.5. Moneyline => margin > 0.
          subject = o.name;
          side = 'Over';
          point = m.key === 'h2h' ? 0 : -(o.point ?? 0);
        } else if (def.subjectType === 'game') {
          subject = 'Game';
          side = o.name === 'Under' ? 'Under' : 'Over';
          point = o.point ?? NaN;
        } else if (def.yesNo) {
          if (o.name === 'No') continue;
          subject = o.description ?? o.name;
          side = 'Over';
          point = 0.5;
        } else {
          subject = o.description ?? '';
          if (o.name !== 'Over' && o.name !== 'Under') continue;
          side = o.name;
          point = o.point ?? NaN;
        }
        if (!subject || !Number.isFinite(point) || !Number.isFinite(o.price)) continue;
        raws.push({ marketKey: m.key, statKey: def.statKey, subjectType: def.subjectType, subject, side, point, book: bm.key, price: o.price });
      }
    }
  }

  // Index every price so the opposite side at the same book can be found.
  const priceAt = new Map<string, number>();
  const k = (statKey: string, subject: string, side: Side, point: number, book: string) =>
    `${statKey}|${subject}|${side}|${point}|${book}`;
  for (const r of raws) priceAt.set(k(r.statKey, r.subject, r.side, r.point, r.book), r.price);

  const teams = [data.home_team, data.away_team];
  const opposite = (r: Raw): number | undefined => {
    if (r.statKey === 'margin') {
      const other = teams.find((t) => t !== r.subject);
      return other ? priceAt.get(k('margin', other, 'Over', r.point === 0 ? 0 : -r.point, r.book)) : undefined;
    }
    return priceAt.get(k(r.statKey, r.subject, r.side === 'Over' ? 'Under' : 'Over', r.point, r.book));
  };

  // Merge main and alt markets: the same line from both becomes one MarketLine labelled "main".
  const lines = new Map<string, MarketLine>();
  for (const r of raws) {
    const lk = `${r.statKey}|${r.subject}|${r.side}|${r.point}`;
    let line = lines.get(lk);
    if (!line) {
      const subjectName = r.subjectType === 'team' ? teamNames[r.subject] ?? r.subject : r.subject;
      line = { marketKey: r.marketKey, subjectType: r.subjectType, subjectName, statKey: r.statKey, side: r.side, point: r.point, prices: [] };
      lines.set(lk, line);
    } else if (!r.marketKey.includes('alternate')) {
      line.marketKey = r.marketKey;
    }
    const p: OutcomePrice = { book: r.book, price: r.price, opposingPrice: opposite(r) };
    const existing = line.prices.find((x) => x.book === r.book);
    if (existing) {
      if (r.price > existing.price) Object.assign(existing, p);
    } else line.prices.push(p);
  }
  return { lines: [...lines.values()], bookTitles };
}
