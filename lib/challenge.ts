// Server-side read of the daily Challenge: the current run, today's pick and recent days.
import { getChallengeTickets } from './db';
import { challengeRun, honestDailyProb, type ChallengeDay, type ChallengeRun } from './engine/challenge';
import { etDate } from './time';
import { ticketFromRow, type TicketView } from './view';

export interface ChallengeState {
  run: ChallengeRun;
  today: TicketView | null;
  /** Newest first. */
  days: (ChallengeDay & { picks: string; odds: number })[];
  /** Daily win chance to quote: the picks' market-anchored chance (75-85%), pulled toward the real record. */
  avgProb: number;
}

export async function getChallengeState(limit = 120): Promise<ChallengeState> {
  const rows = await getChallengeTickets(limit);
  const days = rows.map((r) => ({
    date: r.slate_date,
    status: r.status as ChallengeDay['status'],
    decimal: Number(r.decimal_odds),
    settledDecimal: r.settled_decimal,
    prob: Number(r.model_prob),
    odds: Number(r.american_odds),
    picks: (r.legs ?? []).map((l) => l.selection).join(' + '),
  }));
  const todayRow = rows.find((r) => r.slate_date === etDate());
  const probs = days.slice(0, 30).map((d) => d.prob).filter((p) => p > 0);
  const run = challengeRun(days.filter((d) => d.status !== 'pending'));
  return {
    run,
    today: todayRow ? ticketFromRow(todayRow) : null,
    days,
    avgProb: honestDailyProb(probs, run.wins, run.losses),
  };
}
