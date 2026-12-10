// Where a leg stands during a game, from the live box score (no React, no server imports).
import type { LegTrack, LegView } from './view';

/** Same shape as lib/data/live.ts LiveGame (kept here so client code has no server imports). */
export interface LiveGame {
  eventId: string;
  state: 'pre' | 'in' | 'post';
  detail: string;
  teams: Record<string, number>;
  players: Record<string, Record<string, number>>;
}

export type LiveState = 'live' | 'hit' | 'miss' | 'waiting';

export interface LiveLeg {
  state: LiveState;
  /** 'in' or 'post' game */
  game: LiveGame;
  current: number | null;
  /** 0..1 fill for the progress bar */
  fill: number;
  /** short status, e.g. "Needs 4", "Hit", "Busted", "Covering by 6" */
  label: string;
  /** e.g. "11 / 14.5 PTS" or "CHA 88" */
  value: string;
}

const SHORT: Record<string, string> = {
  points: 'PTS', rebounds: 'REB', assists: 'AST', threes: '3PM', blocks: 'BLK', steals: 'STL', turnovers: 'TO',
  pra: 'PRA', pr: 'P+R', pa: 'P+A', ra: 'R+A', pass_yds: 'PASS YDS', pass_tds: 'PASS TD', pass_completions: 'CMP',
  pass_attempts: 'ATT', pass_interceptions: 'INT', rush_yds: 'RUSH YDS', rush_attempts: 'CAR', receptions: 'REC',
  reception_yds: 'REC YDS', rush_reception_yds: 'RUSH+REC', pass_rush_yds: 'PASS+RUSH', pass_longest: 'LONG',
  rush_longest: 'LONG', reception_longest: 'LONG', anytime_td: 'TD', team_points: 'PTS', game_points: 'TOTAL',
  goals: 'G', shots_on_goal: 'SOG', blocked_shots: 'BLK', saves: 'SV', pp_points: 'PPP',
};

/** Legs whose game is under way (or just ended) and that the grader hasn't settled yet. */
export function trackable(l: LegView, now = Date.now()): l is LegView & { track: LegTrack } {
  if (!l.track || (l.result && l.result !== 'pending')) return false;
  const start = new Date(l.commenceTime).getTime();
  return now >= start - 5 * 60_000 && now - start < 7 * 3600_000;
}

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/** Where one leg stands right now. */
export function liveFor(l: LegView, all: Map<string, LiveGame>): LiveLeg | null {
  if (!trackable(l)) return null;
  const t = l.track;
  const game = all.get(`${t.sport}:${t.eventId}`);
  if (!game || game.state === 'pre') return null;
  const final = game.state === 'post';
  const unit = t.sport === 'nhl' && (t.statKey === 'team_points' || t.statKey === 'game_points') ? 'GOALS' : SHORT[t.statKey] ?? '';

  let current: number | null = null;
  if (t.subjectType === 'player') {
    current = t.subjectId ? game.players[t.subjectId]?.[t.statKey] ?? null : null;
    if (current === null) {
      return { state: 'waiting', game, current, fill: 0, label: final ? 'Did not play' : 'No stats yet', value: `0 / ${fmt(t.line)} ${unit}`.trim() };
    }
  } else {
    const ids = Object.keys(game.teams);
    const mine = t.subjectId && t.subjectId in game.teams ? t.subjectId : ids[0];
    const theirs = ids.find((id) => id !== mine) ?? mine;
    if (t.statKey === 'game_points') current = ids.reduce((sum, id) => sum + (game.teams[id] ?? 0), 0);
    else if (t.statKey === 'team_points') current = game.teams[mine] ?? 0;
    else if (t.statKey === 'margin') current = (game.teams[mine] ?? 0) - (game.teams[theirs] ?? 0);
  }
  if (current === null) return null;

  // Spreads and moneylines swing both ways: never "locked" until the final.
  if (t.statKey === 'margin') {
    const winning = current > t.line;
    const lead = current === 0 ? 'Tied' : current > 0 ? `Up ${fmt(current)}` : `Down ${fmt(-current)}`;
    const cushion = Math.abs(current - t.line);
    return {
      state: final ? (winning ? 'hit' : 'miss') : 'live',
      game,
      current,
      fill: winning ? 1 : Math.max(0, 1 - cushion / 15),
      label: final ? (winning ? 'Hit' : 'Missed') : winning ? `Covering by ${fmt(cushion)}` : `Short by ${fmt(cushion)}`,
      value: lead,
    };
  }

  const value = `${fmt(current)} / ${fmt(t.line)} ${unit}`.trim();
  const fill = t.line > 0 ? Math.min(1, current / t.line) : current > 0 ? 1 : 0;
  if (t.side === 'Over') {
    // Counting stats only go up: once past the line it's in.
    if (current > t.line) return { state: 'hit', game, current, fill: 1, label: 'Hit', value };
    if (final) return { state: 'miss', game, current, fill, label: 'Missed', value };
    const need = Math.floor(t.line) + 1 - current;
    return { state: 'live', game, current, fill, label: `Needs ${fmt(need)}`, value };
  }
  if (current > t.line) return { state: 'miss', game, current, fill: 1, label: 'Busted', value };
  if (final) return { state: 'hit', game, current, fill, label: 'Hit', value };
  return { state: 'live', game, current, fill, label: `${fmt(t.line - current)} to spare`, value };
}
