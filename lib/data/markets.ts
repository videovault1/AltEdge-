// Which sportsbook markets the app studies, and how each maps onto a stat the engine can model.
import type { Sport, SubjectType } from '../engine/types';

export interface MarketDef {
  subjectType: SubjectType;
  statKey: string;
  group: string; // UI grouping
  /** "Yes/No" markets like anytime TD or anytime goal: Yes = Over 0.5 */
  yesNo?: boolean;
}

const GAME: Record<string, MarketDef> = {
  h2h: { subjectType: 'team', statKey: 'margin', group: 'Game lines' },
  spreads: { subjectType: 'team', statKey: 'margin', group: 'Game lines' },
  alternate_spreads: { subjectType: 'team', statKey: 'margin', group: 'Game lines' },
  totals: { subjectType: 'game', statKey: 'game_points', group: 'Game lines' },
  alternate_totals: { subjectType: 'game', statKey: 'game_points', group: 'Game lines' },
  team_totals: { subjectType: 'team', statKey: 'team_points', group: 'Game lines' },
  alternate_team_totals: { subjectType: 'team', statKey: 'team_points', group: 'Game lines' },
};

function props(map: Record<string, string>, group: string): Record<string, MarketDef> {
  const out: Record<string, MarketDef> = {};
  for (const [base, statKey] of Object.entries(map)) {
    out[base] = { subjectType: 'player', statKey, group };
    out[`${base}_alternate`] = { subjectType: 'player', statKey, group };
  }
  return out;
}

export const MARKETS: Record<Sport, Record<string, MarketDef>> = {
  nba: {
    ...GAME,
    ...props(
      {
        player_points: 'points',
        player_rebounds: 'rebounds',
        player_assists: 'assists',
        player_threes: 'threes',
        player_blocks: 'blocks',
        player_steals: 'steals',
        player_turnovers: 'turnovers',
        player_points_rebounds_assists: 'pra',
        player_points_rebounds: 'pr',
        player_points_assists: 'pa',
        player_rebounds_assists: 'ra',
      },
      'Player props',
    ),
  },
  nfl: {
    ...GAME,
    ...props(
      {
        player_pass_yds: 'pass_yds',
        player_pass_tds: 'pass_tds',
        player_pass_completions: 'pass_completions',
        player_pass_attempts: 'pass_attempts',
        player_pass_interceptions: 'pass_interceptions',
        player_pass_longest_completion: 'pass_longest',
        player_rush_yds: 'rush_yds',
        player_rush_attempts: 'rush_attempts',
        player_rush_longest: 'rush_longest',
        player_receptions: 'receptions',
        player_reception_yds: 'reception_yds',
        player_reception_longest: 'reception_longest',
        player_rush_reception_yds: 'rush_reception_yds',
      },
      'Player props',
    ),
    player_anytime_td: { subjectType: 'player', statKey: 'anytime_td', group: 'Player props', yesNo: true },
  },
  nhl: {
    ...GAME,
    ...props(
      {
        player_points: 'points',
        player_goals: 'goals',
        player_assists: 'assists',
        player_shots_on_goal: 'shots_on_goal',
        player_blocked_shots: 'blocked_shots',
        player_power_play_points: 'pp_points',
        player_total_saves: 'saves',
      },
      'Player props',
    ),
    player_goal_scorer_anytime: { subjectType: 'player', statKey: 'goals', group: 'Player props', yesNo: true },
  },
  // Fights are read by lib/data/mma.ts (fight winner + total rounds from the bulk odds endpoint).
  mma: {},
};

/** Default markets pulled each day. Each market costs 1 Odds API credit per game. Override with env. */
const DEFAULT_MARKETS: Record<Sport, string[]> = {
  nba: [
    'h2h',
    'spreads',
    'alternate_spreads',
    'totals',
    'alternate_totals',
    'team_totals',
    'alternate_team_totals',
    'player_points',
    'player_points_alternate',
    'player_rebounds',
    'player_rebounds_alternate',
    'player_assists',
    'player_assists_alternate',
    'player_threes',
    'player_threes_alternate',
    'player_points_rebounds_assists',
    'player_points_rebounds_assists_alternate',
    'player_blocks',
    'player_blocks_alternate',
    'player_steals',
    'player_steals_alternate',
    'player_turnovers',
  ],
  nfl: [
    'h2h',
    'spreads',
    'alternate_spreads',
    'totals',
    'alternate_totals',
    'team_totals',
    'alternate_team_totals',
    'player_pass_yds',
    'player_pass_yds_alternate',
    'player_pass_tds',
    'player_pass_tds_alternate',
    'player_rush_yds',
    'player_rush_yds_alternate',
    'player_receptions',
    'player_receptions_alternate',
    'player_reception_yds',
    'player_reception_yds_alternate',
    'player_anytime_td',
  ],
  nhl: [
    'h2h',
    'spreads',
    'alternate_spreads',
    'totals',
    'alternate_totals',
    'team_totals',
    'alternate_team_totals',
    'player_points',
    'player_points_alternate',
    'player_goal_scorer_anytime',
    'player_assists',
    'player_shots_on_goal',
    'player_shots_on_goal_alternate',
    'player_blocked_shots',
    'player_blocked_shots_alternate',
    'player_total_saves',
    'player_total_saves_alternate',
    'player_power_play_points',
  ],
  mma: [],
};

export function marketsFor(sport: Sport): string[] {
  const env = process.env[`ODDS_MARKETS_${sport.toUpperCase()}`];
  const list = env ? env.split(',').map((s) => s.trim()).filter(Boolean) : DEFAULT_MARKETS[sport];
  return list.filter((m) => MARKETS[sport][m]);
}

/** Line types users can target in the builder, grouped for the UI. */
export const LINE_CHOICES: Record<Sport, { statKey: string; label: string; group: string }[]> = {
  nba: [
    { statKey: 'margin', label: 'Spread / ML', group: 'Game' },
    { statKey: 'game_points', label: 'Game total', group: 'Game' },
    { statKey: 'team_points', label: 'Team total', group: 'Game' },
    { statKey: 'points', label: 'Points', group: 'Player' },
    { statKey: 'rebounds', label: 'Rebounds', group: 'Player' },
    { statKey: 'assists', label: 'Assists', group: 'Player' },
    { statKey: 'threes', label: '3PM', group: 'Player' },
    { statKey: 'pra', label: 'PRA', group: 'Player' },
    { statKey: 'pr', label: 'Pts+Reb', group: 'Player' },
    { statKey: 'pa', label: 'Pts+Ast', group: 'Player' },
    { statKey: 'ra', label: 'Reb+Ast', group: 'Player' },
    { statKey: 'blocks', label: 'Blocks', group: 'Player' },
    { statKey: 'steals', label: 'Steals', group: 'Player' },
  ],
  nfl: [
    { statKey: 'margin', label: 'Spread / ML', group: 'Game' },
    { statKey: 'game_points', label: 'Game total', group: 'Game' },
    { statKey: 'team_points', label: 'Team total', group: 'Game' },
    { statKey: 'pass_yds', label: 'Pass yds', group: 'Player' },
    { statKey: 'pass_tds', label: 'Pass TDs', group: 'Player' },
    { statKey: 'rush_yds', label: 'Rush yds', group: 'Player' },
    { statKey: 'receptions', label: 'Receptions', group: 'Player' },
    { statKey: 'reception_yds', label: 'Rec yds', group: 'Player' },
    { statKey: 'rush_reception_yds', label: 'Rush+Rec yds', group: 'Player' },
    { statKey: 'anytime_td', label: 'Anytime TD', group: 'Player' },
    { statKey: 'pass_completions', label: 'Completions', group: 'Player' },
  ],
  nhl: [
    { statKey: 'margin', label: 'Puck line / ML', group: 'Game' },
    { statKey: 'game_points', label: 'Game total', group: 'Game' },
    { statKey: 'team_points', label: 'Team total', group: 'Game' },
    { statKey: 'points', label: 'Points', group: 'Player' },
    { statKey: 'goals', label: 'Goals', group: 'Player' },
    { statKey: 'assists', label: 'Assists', group: 'Player' },
    { statKey: 'shots_on_goal', label: 'Shots on goal', group: 'Player' },
    { statKey: 'blocked_shots', label: 'Blocked shots', group: 'Player' },
    { statKey: 'saves', label: 'Saves', group: 'Player' },
    { statKey: 'pp_points', label: 'PP points', group: 'Player' },
  ],
  mma: [
    { statKey: 'fight_win', label: 'Moneyline', group: 'Fight' },
    { statKey: 'rounds', label: 'Total rounds', group: 'Fight' },
    { statKey: 'distance', label: 'Goes the distance', group: 'Fight' },
    { statKey: 'win_ko', label: 'Wins by KO/TKO', group: 'Method' },
    { statKey: 'win_sub', label: 'Wins by submission', group: 'Method' },
    { statKey: 'win_dec', label: 'Wins by decision', group: 'Method' },
  ],
};
