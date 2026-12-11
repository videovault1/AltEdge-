// UI view models shared by server pages and client components (no server imports here).
import type { CandidateLeg, Sport, Ticket, TicketStyle, Tier } from './engine/types';

/** What live tracking needs to find a leg's number in the game's box score. */
export interface LegTrack {
  sport: 'nba' | 'nfl' | 'nhl';
  eventId: string;
  subjectType: 'team' | 'game' | 'player';
  /** athlete id for players, team id for team totals and spreads */
  subjectId?: string;
  statKey: string;
  side: 'Over' | 'Under';
  line: number;
}

export interface LegView {
  id?: string; // candidate id (pool legs only), used for hand-built slips
  track?: LegTrack;
  subject?: string;
  statKey?: string;
  side?: 'Over' | 'Under';
  selection: string;
  label: string;
  matchup: string;
  commenceTime: string;
  lineType: string;
  price: number;
  book: string;
  pricing?: 'book' | 'model';
  modelProb: number;
  impliedProb: number;
  edge: number;
  streak: number;
  hitL10: string;
  h2h: string;
  reasons: string[];
  flags: string[];
  result?: string;
  actual?: number | null;
}

/** Risky / Very Risky ticket styles. */
export const STYLE_LABEL: Record<TicketStyle, string> = { best: 'Best chances', streak: 'Hot streaks' };

export interface TicketView {
  id?: string;
  tier: Tier;
  ticketNo: number;
  style?: TicketStyle | null;
  americanOdds: number;
  decimalOdds: number;
  modelProb: number;
  edge: number;
  status?: string;
  summary?: string | null;
  tracked?: boolean;
  /** A built draft the owner can still add to their record (before any game starts). */
  canTrack?: boolean;
  /** Owner can still share it to the feed (their own app-built ticket, before any game starts). */
  canPost?: boolean;
  posted?: boolean;
  legs: LegView[];
}

export function legFromCandidate(l: CandidateLeg): LegView {
  return {
    id: l.id,
    subject: l.subjectName,
    statKey: l.statKey,
    side: l.side,
    track: l.espnEventId && l.sport !== 'mma'
      ? { sport: l.sport, eventId: l.espnEventId, subjectType: l.subjectType, subjectId: l.subjectEspnId, statKey: l.statKey, side: l.side, line: l.line }
      : undefined,
    selection: l.selection,
    label: l.marketLabel,
    matchup: l.matchup,
    commenceTime: l.commenceTime,
    lineType: l.lineType,
    price: l.price,
    book: l.book,
    pricing: l.pricing,
    modelProb: l.modelProb,
    impliedProb: l.impliedProb,
    edge: l.edge,
    streak: l.streak,
    hitL10: `${l.hitL10.hits}/${l.hitL10.games}`,
    h2h: l.h2h.games ? `${l.h2h.hits}/${l.h2h.games}` : '',
    reasons: l.reasons,
    flags: l.flags,
  };
}

export function ticketFromEngine(t: Ticket, id?: string, tracked = false): TicketView {
  return {
    id,
    tier: t.tier,
    ticketNo: t.ticketNo,
    style: t.style,
    americanOdds: t.americanOdds,
    decimalOdds: t.decimalOdds,
    modelProb: t.modelProb,
    edge: t.edge,
    tracked: !!id && tracked,
    canTrack: !!id && !tracked,
    canPost: !!id,
    status: 'pending',
    legs: t.legs.map(legFromCandidate),
  };
}

interface RowLike {
  id: string;
  source?: string;
  style?: TicketStyle | null;
  tracked?: boolean | null;
  tier: Tier;
  ticket_no: number;
  american_odds: number;
  decimal_odds: number;
  model_prob: number;
  edge: number;
  status: string;
  summary: string | null;
  legs?: {
    selection: string;
    market_label: string;
    matchup: string;
    commence_time: string;
    line_type: string;
    price: number;
    book: string;
    pricing?: 'book' | 'model';
    model_prob: number;
    implied_prob: number;
    edge: number;
    streak: number;
    hit_l10: string;
    h2h: string;
    sport?: Sport;
    espn_event_id?: string | null;
    subject_type?: 'team' | 'game' | 'player';
    subject_espn_id?: string | null;
    stat_key?: string;
    side?: 'Over' | 'Under';
    line?: number;
    reasons: string[];
    flags: string[];
    result: string;
    actual: number | null;
  }[];
}

export function ticketFromRow(r: RowLike): TicketView {
  return {
    id: r.id,
    tier: r.tier,
    ticketNo: r.ticket_no,
    style: r.style,
    americanOdds: Number(r.american_odds),
    decimalOdds: Number(r.decimal_odds),
    modelProb: Number(r.model_prob),
    edge: Number(r.edge),
    status: r.status,
    summary: r.summary,
    tracked: r.source === 'tailored' && r.tracked !== false,
    legs: (r.legs ?? []).map((l) => ({
      track:
        l.espn_event_id && l.sport && l.sport !== 'mma' && l.subject_type && l.stat_key && l.side && l.line !== undefined
          ? {
              sport: l.sport,
              eventId: l.espn_event_id,
              subjectType: l.subject_type,
              subjectId: l.subject_espn_id ?? undefined,
              statKey: l.stat_key,
              side: l.side,
              line: Number(l.line),
            }
          : undefined,
      selection: l.selection,
      label: l.market_label,
      matchup: l.matchup,
      commenceTime: l.commence_time,
      lineType: l.line_type,
      price: Number(l.price),
      book: l.book,
      pricing: l.pricing ?? 'book',
      modelProb: Number(l.model_prob),
      impliedProb: Number(l.implied_prob),
      edge: Number(l.edge),
      streak: Number(l.streak ?? 0),
      hitL10: l.hit_l10,
      h2h: l.h2h,
      reasons: l.reasons ?? [],
      flags: l.flags ?? [],
      result: l.result,
      actual: l.actual,
    })),
  };
}

/** A ticket can be posted while every leg's game is still in the future. */
export function notStarted(t: TicketView): boolean {
  return t.legs.length > 0 && t.legs.every((l) => new Date(l.commenceTime).getTime() > Date.now());
}

export function fmtOdds(a: number): string {
  return a > 0 ? `+${a}` : `${a}`;
}

export function fmtPct(p: number, dp = 0): string {
  return `${(p * 100).toFixed(dp)}%`;
}
