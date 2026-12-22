// The sportsbook apps a member can pick. Picks, Build and the Challenge then use that app's lines and prices.
// Safe for client and server.

export interface Sportsbook {
  /** Our id, saved on the profile. */
  key: string;
  name: string;
  /** The Odds API bookmaker keys for this app, first match wins (Hard Rock's Florida feed only differs when its odds do). */
  feeds: string[];
  /** Web links that open the app when it's installed: its home, and its NBA / NFL / NHL pages where we know them. */
  links: { home: string; nba?: string; nfl?: string; nhl?: string };
}

export const SPORTSBOOKS: Sportsbook[] = [
  {
    key: 'draftkings',
    name: 'DraftKings',
    feeds: ['draftkings'],
    links: {
      home: 'https://sportsbook.draftkings.com/',
      nba: 'https://sportsbook.draftkings.com/leagues/basketball/nba',
      nfl: 'https://sportsbook.draftkings.com/leagues/football/nfl',
      nhl: 'https://sportsbook.draftkings.com/leagues/hockey/nhl',
    },
  },
  {
    key: 'fanduel',
    name: 'FanDuel',
    feeds: ['fanduel'],
    links: {
      home: 'https://sportsbook.fanduel.com/',
      nba: 'https://sportsbook.fanduel.com/navigation/nba',
      nfl: 'https://sportsbook.fanduel.com/navigation/nfl',
      nhl: 'https://sportsbook.fanduel.com/navigation/nhl',
    },
  },
  { key: 'hardrock', name: 'Hard Rock Bet', feeds: ['hardrockbet_fl', 'hardrockbet'], links: { home: 'https://app.hardrock.bet/' } },
  { key: 'betmgm', name: 'BetMGM', feeds: ['betmgm'], links: { home: 'https://sports.betmgm.com/' } },
  { key: 'caesars', name: 'Caesars', feeds: ['williamhill_us'], links: { home: 'https://sportsbook.caesars.com/' } },
  { key: 'fanatics', name: 'Fanatics', feeds: ['fanatics'], links: { home: 'https://sportsbook.fanatics.com/' } },
  { key: 'thescore', name: 'theScore Bet', feeds: ['espnbet'], links: { home: 'https://thescore.bet/' } },
  { key: 'betrivers', name: 'BetRivers', feeds: ['betrivers'], links: { home: 'https://www.betrivers.com/' } },
  { key: 'bally', name: 'Bally Bet', feeds: ['ballybet'], links: { home: 'https://play.ballybet.com/' } },
];

/** Where "Open in my app" goes for a ticket: the app's page for that league, else its home. */
export function bookLink(book: Sportsbook, sport?: string): string {
  return (sport === 'nba' || sport === 'nfl' || sport === 'nhl' ? book.links[sport] : undefined) ?? book.links.home;
}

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
