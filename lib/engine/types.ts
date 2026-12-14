// Core types shared by the data layer, the engine and the UI.

export type Sport = 'nba' | 'nfl' | 'nhl' | 'mma';
/** Official tickets can also mix sports. */
export type SlateSport = Sport | 'mix';
/** Sports with premade (official) tickets. MMA is Build-only: never premade, never in Mix. */
export const SPORTS: Sport[] = ['nba', 'nfl', 'nhl'];
export const SLATE_SPORTS: SlateSport[] = ['nba', 'nfl', 'nhl', 'mix'];
export const SPORT_LABEL: Record<SlateSport, string> = { nba: 'NBA', nfl: 'NFL', nhl: 'NHL', mma: 'UFC/MMA', mix: 'Mix' };

/** Reads a sport from a query string or body; 'mix' only where mixed slates make sense. */
export function parseSport(v: unknown, allowMix = true): SlateSport {
  const s = typeof v === 'string' ? v.toLowerCase() : '';
  if (s === 'nfl' || s === 'nhl' || s === 'mma') return s;
  if (s === 'ufc') return 'mma';
  if (s === 'mix' && allowMix) return 'mix';
  return 'nba';
}
export type Tier = 'super_safe' | 'safe' | 'risky' | 'very_risky';
export type Side = 'Over' | 'Under';
export type SubjectType = 'team' | 'game' | 'player';
export type RiskClass = 'anchor' | 'core' | 'value' | 'longshot';
export type LineType = 'main' | 'alt';

export interface TeamRef {
  espnId: string;
  name: string; // full display name, e.g. "Los Angeles Lakers"
  abbr: string;
}

/** One past game for one subject (team, game total or player). */
export interface GameLogEntry {
  eventId: string;
  date: string; // ISO
  season: number;
  opponentId: string;
  opponentName: string;
  home: boolean;
  value: number; // the stat being studied in this game
  minutes?: number; // players only (NBA)
  /** Players: the game's opportunity (minutes, time on ice, targets, carries, pass attempts). */
  volume?: number;
}

/** A single offered price for one side of one line at one sportsbook. */
export interface OutcomePrice {
  book: string;
  price: number; // American odds
  opposingPrice?: number; // the other side at the same point and book, if offered
}

/** One side of one line, with prices from every book that offers it. */
export interface MarketLine {
  marketKey: string; // The Odds API market key
  subjectType: SubjectType;
  subjectName: string; // team name, player name, or "Game"
  statKey: string; // see STAT_LABELS
  side: Side;
  point: number;
  prices: OutcomePrice[];
  /** No sportsbook price: the engine prices it from its own probability (free data mode). */
  modelPriced?: boolean;
  lineType?: LineType;
}

export interface InjuryNote {
  player: string;
  teamId: string;
  status: string; // Out, Doubtful, Questionable, Day-To-Day
  detail?: string;
}

/** Everything the engine knows about one subject going into one game. */
/** Both teams' recency-weighted scoring for and against (shrunk toward the league), for totals. */
export interface MatchupRatings {
  /** League points (goals) per team-game this season. */
  league: number;
  home: { for: number; against: number; rest?: number };
  away: { for: number; against: number; rest?: number };
}

export interface SubjectContext {
  history: GameLogEntry[]; // newest first, last ~2 seasons
  team: TeamRef; // the subject's team (for game totals: the home team)
  opponent: TeamRef;
  isHome: boolean;
  currentSeason: number;
  /** Opponent's blended average scoring margin (strength), used for spreads / moneyline. */
  oppNet?: number;
  /** Opponent's recent points allowed vs league average (defense / pace proxy). */
  oppDefense?: { allowedAvg: number; leagueAvg: number; games: number };
  restDays?: number;
  /** Additive adjustment to the projection from changed variables (injuries etc). */
  projectionAdj?: number;
  /** Multiplier on the projection (e.g. passing yards in high wind). */
  projectionMult?: number;
  adjNotes?: string[];
  /** For game totals: the second team's history of game-total points. */
  secondaryHistory?: GameLogEntry[];
  /** Team and game totals: both sides' attack and defense, home edge and rest. */
  ratings?: MatchupRatings;
}

export interface HitCount {
  hits: number;
  games: number;
}

export interface CandidateLeg {
  id: string;
  sport: Sport;
  oddsEventId: string;
  espnEventId?: string;
  commenceTime: string;
  matchup: string; // "LAL @ DEN"
  homeTeam: TeamRef;
  awayTeam: TeamRef;
  marketKey: string;
  marketLabel: string; // "Lakers team total", "LeBron James points"
  selection: string; // what the bettor clicks: "Lakers -5.5", "LeBron James Over 24.5 points"
  lineType: LineType;
  /** 'book' = a real sportsbook price; 'model' = target price (take it at this price or better). */
  pricing: 'book' | 'model';
  fairPrice?: number; // model legs: the no-margin fair price
  subjectType: SubjectType;
  subjectName: string;
  subjectEspnId?: string; // athlete id for players, team id for team totals
  statKey: string;
  side: Side;
  line: number;
  mainLine?: number; // estimated standard line for this subject
  price: number; // best American price across books
  book: string;
  /** How many sportsbooks offer this exact line (more = easier to find on whatever app someone uses). */
  books?: number;
  /** This line's price at every book that offers it (Odds API bookmaker key -> American price). */
  odds?: Record<string, number>;
  impliedProb: number;
  fairProb?: number; // de-vigged when both sides are offered
  modelProb: number;
  edge: number; // modelProb - impliedProb
  ev: number; // expected return per $1
  projection: number;
  stdev: number;
  sample: number;
  hitL5: HitCount;
  hitL10: HitCount;
  hitSeason: HitCount;
  h2h: HitCount & { avg?: number };
  streak: number; // consecutive most-recent games clearing this line on this side
  oppositeStreak: number; // consecutive games clearing on the other side
  confidence: number; // 0..1, sample-size and stability driven
  riskClass: RiskClass;
  hiddenHitRate: boolean; // alt line with a hit rate well above its payout's implied odds
  reasons: string[];
  flags: string[]; // variables that changed (injuries, rest, venue)
}

/** Risky / Very Risky come in two styles: the best chance at the payout, or hot streaks only. */
export type TicketStyle = 'best' | 'streak';

export interface Ticket {
  sport: SlateSport;
  tier: Tier;
  ticketNo: number;
  style?: TicketStyle;
  legs: CandidateLeg[];
  decimalOdds: number;
  americanOdds: number;
  modelProb: number;
  impliedProb: number;
  edge: number;
  ev: number;
}

export const STAT_LABELS: Record<string, string> = {
  fight_win: 'to win',
  win_ko: 'by KO/TKO',
  win_sub: 'by submission',
  win_dec: 'by decision',
  distance: 'goes the distance',
  rounds: 'total rounds',
  goals: 'goals',
  shots_on_goal: 'shots on goal',
  blocked_shots: 'blocked shots',
  saves: 'saves',
  pp_points: 'power play points',
  margin: 'spread',
  moneyline: 'moneyline',
  team_points: 'team total',
  game_points: 'game total',
  points: 'points',
  rebounds: 'rebounds',
  assists: 'assists',
  threes: '3-pointers made',
  blocks: 'blocks',
  steals: 'steals',
  turnovers: 'turnovers',
  pra: 'pts + reb + ast',
  pr: 'pts + reb',
  pa: 'pts + ast',
  ra: 'reb + ast',
  pass_yds: 'passing yards',
  pass_tds: 'passing TDs',
  pass_completions: 'completions',
  pass_attempts: 'pass attempts',
  pass_interceptions: 'interceptions thrown',
  rush_yds: 'rushing yards',
  rush_attempts: 'rush attempts',
  receptions: 'receptions',
  reception_yds: 'receiving yards',
  rush_reception_yds: 'rush + rec yards',
  pass_rush_yds: 'pass + rush yards',
  pass_longest: 'longest completion',
  rush_longest: 'longest rush',
  reception_longest: 'longest reception',
  anytime_td: 'anytime TD',
};

/** Lines with no over/under: a side, a moneyline or a way to win. They show under any side filter. */
export const SIDELESS = new Set(['margin', 'fight_win', 'win_ko', 'win_sub', 'win_dec']);

/** "Over" / "Under" as a person would say it for this line ("Yes"/"No" for goes the distance). */
export function sideText(statKey: string, side: Side): string {
  if (SIDELESS.has(statKey)) return '';
  if (statKey === 'distance') return side === 'Over' ? 'Yes' : 'No';
  return side;
}

/** Count-type stats with small means, modelled as Poisson rather than normal. */
export const COUNT_STATS = new Set([
  'threes',
  'blocks',
  'steals',
  'turnovers',
  'pass_tds',
  'pass_interceptions',
  'receptions',
  'anytime_td',
  'goals',
  'shots_on_goal',
  'blocked_shots',
  'pp_points',
]);
