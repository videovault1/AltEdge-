// Parts of the Picks screen that load on their own, so the day's tickets never wait for them.
import { ChallengeCard } from '@/components/ChallengeCard';
import { LongshotPopup } from '@/components/LongshotPopup';
import { getChallengeState, getMyChallenge } from '@/lib/challenge';
import { getTodaysLongshot } from '@/lib/pipeline/longshot';
import type { Sportsbook } from '@/lib/books';

/** The Daily Challenge and NBA Unders Ladder cards. */
export async function HomeLadders({ userId, book }: { userId: string; book: Sportsbook | null }) {
  const [challenge, mine, nba, mineNba] = await Promise.all([
    getChallengeState(30).catch(() => null),
    getMyChallenge(userId).catch(() => null),
    getChallengeState(30, 'nba').catch(() => null),
    getMyChallenge(userId, 'nba').catch(() => null),
  ]);
  return (
    <>
      {challenge && <ChallengeCard tally={challenge} today={challenge.today} mine={mine} book={book} />}
      {nba && <ChallengeCard kind="nba" tally={nba} today={nba.today} mine={mineNba} book={book} />}
    </>
  );
}

/** Today's Plus Money Play button (and its once-a-day sheet). */
export async function LongshotSlot({ book }: { book: Sportsbook | null }) {
  const play = await getTodaysLongshot().catch(() => null);
  return <LongshotPopup play={play} book={book} />;
}

export function LaddersSkeleton() {
  return (
    <>
      <div className="sk" style={{ height: 64 }} />
      <div className="sk" style={{ height: 64 }} />
    </>
  );
}
