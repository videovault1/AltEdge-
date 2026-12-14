// The sportsbook apps a member can pick. Picks, Build and the Challenge then use that app's lines and prices.
// Safe for client and server.

export interface Sportsbook {
  /** Our id, saved on the profile. */
  key: string;
  name: string;
  /** The Odds API bookmaker keys for this app, first match wins (Hard Rock's Florida feed only differs when its odds do). */
  feeds: string[];
}

export const SPORTSBOOKS: Sportsbook[] = [
  { key: 'draftkings', name: 'DraftKings', feeds: ['draftkings'] },
  { key: 'fanduel', name: 'FanDuel', feeds: ['fanduel'] },
  { key: 'hardrock', name: 'Hard Rock Bet', feeds: ['hardrockbet_fl', 'hardrockbet'] },
  { key: 'betmgm', name: 'BetMGM', feeds: ['betmgm'] },
  { key: 'caesars', name: 'Caesars', feeds: ['williamhill_us'] },
  { key: 'fanatics', name: 'Fanatics', feeds: ['fanatics'] },
  { key: 'thescore', name: 'theScore Bet', feeds: ['espnbet'] },
  { key: 'betrivers', name: 'BetRivers', feeds: ['betrivers'] },
  { key: 'bally', name: 'Bally Bet', feeds: ['ballybet'] },
];

export function bookByKey(key?: string | null): Sportsbook | null {
  return SPORTSBOOKS.find((b) => b.key === key) ?? null;
}

/** This app's price from a leg's per-feed prices, if it offers the line. */
export function priceAt(odds: Record<string, number> | undefined, book: Sportsbook): number | undefined {
  if (!odds) return undefined;
  for (const f of book.feeds) if (odds[f] !== undefined) return odds[f];
  return undefined;
}

/** What one app offers for a pick: the same line at its price, or its closest line when it doesn't carry that one. */
export interface BookOption {
  price: number;
  /** Set when the app doesn't carry the exact line: its closest one. */
  line?: number;
  selection?: string;
  modelProb?: number;
}
