// Plus Money Play: once a day after the sport runs, the most likely 4-6 leg ticket paying +5000 or more across
// the NBA, NFL and NHL (game totals first), with a plain-English "why it has a chance".
import { longshotTicket, pickLongshot } from '../engine/longshot';
import { errText, getChallengeTickets, getPool, saveChallenge, setState } from '../db';
import { ticketFromRow } from '../view';
import { etDate } from '../time';
import { narrateLadderPick } from './narrate';

export async function generateLongshot({ replace = false }: { replace?: boolean } = {}) {
  const errors: string[] = [];
  const now = Date.now();
  const slateDate = etDate();
  let result: { sport: 'longshot'; slateDate: string; legs: number; odds?: number; prob?: number; pool: number; kept: boolean; errors: string[] } = {
    sport: 'longshot',
    slateDate,
    legs: 0,
    pool: 0,
    kept: false,
    errors,
  };
  try {
    const pool = (await getPool('mix', true)).legs.filter((l) => etDate(new Date(l.commenceTime)) === slateDate && new Date(l.commenceTime).getTime() > now);
    result.pool = pool.length;
    const pick = pickLongshot(pool, now);
    if (!pick) {
      errors.push('Not enough fairly priced plus-money lines today for a 4-6 leg ticket at +5000 or more.');
    } else {
      const t = longshotTicket(pick);
      const summary =
        (await narrateLadderPick(t, 'Plus Money Play', true)) ??
        `A real long shot (about 1 in ${Math.round(1 / t.modelProb)}), but every leg is one we think is at least fairly priced: ${pick.legs.map((l) => l.selection).join(', ')}.`;
      const saved = await saveChallenge(slateDate, t, summary, replace, pool, 'longshot');
      result = { ...result, legs: t.legs.length, odds: t.americanOdds, prob: t.modelProb, kept: saved.kept };
      if (saved.kept) errors.push(replace ? "Today's play already started; kept it." : "Today's play was already posted; kept it.");
    }
  } catch (e) {
    errors.push(errText(e));
  }
  await setState('last_generate_longshot', { at: new Date().toISOString(), ...result });
  return result;
}

/** Today's Plus Money Play, if posted. */
export async function getTodaysLongshot() {
  const row = (await getChallengeTickets(2, 'longshot')).find((r) => r.slate_date === etDate());
  return row ? ticketFromRow(row) : null;
}
