// The daily Challenge pick: the safest ~-500 play on today's NBA, NFL and NHL board (1-2 legs,
// no player overs). Runs after the sport slates so it reads their freshest line pools.
import { challengeTicket, pickChallenge } from '../engine/challenge';
import { errText, getPool, saveChallenge, setState } from '../db';
import { etDate } from '../time';

export interface ChallengeResult {
  sport: 'challenge';
  slateDate: string;
  legs: number;
  odds?: number;
  prob?: number;
  pool: number;
  kept: boolean;
  errors: string[];
}

/** `replace`: swap out a pick already posted today (admin re-run), if none of its games has started. */
export async function generateChallenge({ replace = false }: { replace?: boolean } = {}): Promise<ChallengeResult> {
  const errors: string[] = [];
  const now = Date.now();
  const slateDate = etDate();
  let result: ChallengeResult = { sport: 'challenge', slateDate, legs: 0, pool: 0, kept: false, errors };
  try {
    // Today's legs only, from every team sport's latest pool.
    const pool = (await getPool('mix', true)).legs.filter((l) => etDate(new Date(l.commenceTime)) === slateDate && new Date(l.commenceTime).getTime() > now);
    result.pool = pool.length;
    const pick = pickChallenge(pool, now);
    if (!pick) {
      errors.push('No 1-2 leg play near -500 cleared the bar today.');
    } else {
      const t = challengeTicket(pick);
      const summary = `Safest play near -500 today: ${pick.legs.map((l) => l.selection).join(' + ')}.`;
      const saved = await saveChallenge(slateDate, t, summary, replace, pool);
      result = { ...result, legs: t.legs.length, odds: t.americanOdds, prob: t.modelProb, kept: saved.kept };
      if (saved.kept) errors.push(replace ? "Today's pick already started; kept it." : "Today's pick was already posted; kept it.");
    }
  } catch (e) {
    errors.push(errText(e));
  }
  await setState('last_generate_challenge', { at: new Date().toISOString(), ...result });
  return result;
}
