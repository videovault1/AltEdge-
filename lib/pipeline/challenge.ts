// The daily ladders' picks: the safest play near -500 (1-2 legs), picked once a day after the sport slates.
// - Daily Challenge: today's NBA, NFL and NHL board, no player overs.
// - NBA Unders Ladder: NBA game total unders, team total unders and spreads only.
import { challengeTicket, nbaLadderEligible, pickChallenge } from '../engine/challenge';
import { errText, getPool, saveChallenge, setState, type Ladder } from '../db';
import { etDate } from '../time';
import { narrateLadderPick } from './narrate';

export interface ChallengeResult {
  sport: 'challenge' | 'ladder_nba';
  slateDate: string;
  legs: number;
  odds?: number;
  prob?: number;
  pool: number;
  kept: boolean;
  errors: string[];
}

const NAME: Record<Ladder, string> = { daily: 'Daily Challenge', nba: 'NBA Unders Ladder' };

/** `replace`: swap out a pick already posted today (admin re-run), if none of its games has started. */
export async function generateChallenge({ replace = false, ladder = 'daily' }: { replace?: boolean; ladder?: Ladder } = {}): Promise<ChallengeResult> {
  const errors: string[] = [];
  const now = Date.now();
  const slateDate = etDate();
  let result: ChallengeResult = { sport: ladder === 'nba' ? 'ladder_nba' : 'challenge', slateDate, legs: 0, pool: 0, kept: false, errors };
  try {
    // Today's games that haven't started, from every team sport's latest pool (or just the NBA's).
    const pool = (await getPool(ladder === 'nba' ? 'nba' : 'mix', true)).legs.filter(
      (l) => etDate(new Date(l.commenceTime)) === slateDate && new Date(l.commenceTime).getTime() > now,
    );
    result.pool = pool.length;
    const pick = ladder === 'nba' ? pickChallenge(pool, now, nbaLadderEligible) : pickChallenge(pool, now);
    if (!pick) {
      errors.push(ladder === 'nba' ? 'No NBA under or spread near -500 cleared the bar today.' : 'No 1-2 leg play near -500 cleared the bar today.');
    } else {
      const t = challengeTicket(pick);
      // The "why", in plain words: the AI's take on the leg reasons, or the first leg's headline reason.
      const summary = (await narrateLadderPick(t, NAME[ladder])) ?? pick.legs[0].reasons[0] ?? `Safest play near -500 today: ${pick.legs.map((l) => l.selection).join(' + ')}.`;
      const saved = await saveChallenge(slateDate, t, summary, replace, pool, ladder);
      result = { ...result, legs: t.legs.length, odds: t.americanOdds, prob: t.modelProb, kept: saved.kept };
      if (saved.kept) errors.push(replace ? "Today's pick already started; kept it." : "Today's pick was already posted; kept it.");
    }
  } catch (e) {
    errors.push(errText(e));
  }
  await setState(ladder === 'nba' ? 'last_generate_ladder_nba' : 'last_generate_challenge', { at: new Date().toISOString(), ...result });
  return result;
}
