// Server-side read of the daily Challenge: the Challenge's own tally, today's pick, and a member's own run.
import { getChallengeTickets, getMyChallengeTicket, getMyChallengeTickets, getOpenRun, getPool, type Ladder, type TicketRow } from './db';
import { challengeRun, customEligible, honestDailyProb, memberRun, type ChallengeDay, type ChallengeRun, type MemberRun } from './engine/challenge';
import { poolAtBook } from './engine/books';
import type { CandidateLeg } from './engine/types';
import type { Sportsbook } from './books';
import { etDate } from './time';
import { ticketFromRow, type TicketView } from './view';

export type DayView = ChallengeDay & { picks: string; odds: number };

export interface ChallengeState {
  /** The daily pick's own tally: every day counts, a loss restarts it. */
  run: ChallengeRun;
  today: TicketView | null;
  /** Newest first. */
  days: DayView[];
  /** Daily win chance to quote: the picks' market-anchored chance (75-85%), pulled toward the real record. */
  avgProb: number;
}

function dayOf(r: TicketRow): DayView {
  return {
    date: r.slate_date,
    status: r.status as ChallengeDay['status'],
    decimal: Number(r.decimal_odds),
    settledDecimal: r.settled_decimal,
    prob: Number(r.model_prob),
    odds: Number(r.american_odds),
    picks: (r.legs ?? []).map((l) => l.selection).join(' + '),
  };
}

export async function getChallengeState(limit = 120, ladder: Ladder = 'daily'): Promise<ChallengeState> {
  const rows = await getChallengeTickets(limit, ladder);
  const days = rows.map(dayOf);
  const todayRow = rows.find((r) => r.slate_date === etDate());
  const probs = days.slice(0, 30).map((d) => d.prob ?? 0).filter((p) => p > 0);
  const run = challengeRun(days.filter((d) => d.status !== 'pending'));
  return {
    run,
    today: todayRow ? ticketFromRow(todayRow) : null,
    days,
    avgProb: honestDailyProb(probs, run.wins, run.losses),
  };
}

/** A member's own run: following the daily pick, or making their own. */
export interface MyChallenge {
  runId: string;
  mode: 'daily' | 'custom';
  stake: number;
  startedOn: string;
  run: MemberRun;
  /** The run's days, newest first. */
  days: DayView[];
  /** Custom runs: the member's own pick for today. */
  today: TicketView | null;
}

export async function getMyChallenge(userId: string, ladder: Ladder = 'daily'): Promise<MyChallenge | null> {
  const r = await getOpenRun(userId, ladder);
  if (!r) return null;
  let rows: TicketRow[];
  let today: TicketView | null = null;
  if (r.mode === 'daily' || ladder === 'nba') {
    rows = (await getChallengeTickets(400, ladder)).filter((t) => t.slate_date >= r.started_on);
  } else {
    rows = await getMyChallengeTickets(userId, r.id);
    const t = rows.find((x) => x.slate_date === etDate());
    today = t ? ticketFromRow(t) : null;
  }
  const days = rows.map(dayOf);
  return { runId: r.id, mode: r.mode, stake: r.stake, startedOn: r.started_on, run: memberRun(days), days, today };
}

/**
 * The day a new run starts: today if today's pick (the daily one, or the member's own) can still be bet,
 * otherwise tomorrow.
 */
export async function runStartDay(userId: string, mode: 'daily' | 'custom', ladder: Ladder = 'daily'): Promise<string> {
  const today = etDate();
  const tomorrow = etDate(new Date(Date.now() + 86400e3));
  const started = (t: TicketRow | null | undefined) => !!t && (t.legs ?? []).some((l) => new Date(l.commence_time).getTime() <= Date.now());
  if (mode === 'daily' || ladder === 'nba') {
    const todays = (await getChallengeTickets(3, ladder)).find((t) => t.slate_date === today);
    return started(todays) ? tomorrow : today;
  }
  return started(await getMyChallengeTicket(userId, today)) ? tomorrow : today;
}

/** Today's lines a member can use for their own Challenge pick, on their app, most likely first (2 rungs per line at most). */
export async function getCustomOptions(book: Sportsbook | null, limit = 80): Promise<CandidateLeg[]> {
  const now = Date.now();
  const today = etDate();
  const legs = poolAtBook((await getPool('mix')).legs, book)
    .filter((l) => etDate(new Date(l.commenceTime)) === today && customEligible(l, now))
    .sort((a, b) => b.modelProb - a.modelProb || a.price - b.price);
  const perLadder = new Map<string, number>();
  const seen = new Set<string>();
  const out: CandidateLeg[] = [];
  for (const l of legs) {
    if (seen.has(l.id)) continue;
    const k = `${l.oddsEventId}|${l.subjectName}|${l.statKey}|${l.side}`;
    const n = perLadder.get(k) ?? 0;
    if (n >= 2) continue;
    perLadder.set(k, n + 1);
    seen.add(l.id);
    out.push(l);
    if (out.length >= limit) break;
  }
  return out;
}
