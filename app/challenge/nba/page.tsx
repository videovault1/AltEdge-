import Link from 'next/link';
import { requireAccess } from '@/lib/auth';
import { getChallengeState, getMyChallenge } from '@/lib/challenge';
import { ChallengeCard } from '@/components/ChallengeCard';
import { BookPicker } from '@/components/BookPicker';
import { bookByKey } from '@/lib/books';
import { expectedRide } from '@/lib/engine/challenge';
import { formatDay } from '@/lib/time';

export const dynamic = 'force-dynamic';

const mark = (s: string) => (s === 'won' ? '✓' : s === 'lost' ? '✗' : s === 'push' ? '–' : '•');

/** The NBA Unders Ladder: one NBA game-total under, team-total under or spread near -500 a day, ridden for 30 days. */
export default async function NbaLadderPage() {
  const v = await requireAccess();
  const book = bookByKey(v.profile.sportsbook);
  const [s, mine] = await Promise.all([getChallengeState(365, 'nba'), getMyChallenge(v.userId, 'nba')]);

  return (
    <div className="stack">
      <div className="section-head">
        <h1>NBA Unders Ladder</h1>
        <p className="muted">
          One NBA pick a day near -500, from the safest kinds of lines: a whole game staying under its total, one team staying under its own total, or a
          spread. No player props, so an injury can&apos;t sink it. Tap Start now with $10, $100 or $1,000 and let the winnings ride for 10, 20 or 30 days;
          a loss ends the run and stays on your card until you start again.
        </p>
      </div>
      <BookPicker value={book?.key ?? null} compact />
      <ChallengeCard kind="nba" tally={s} today={s.today} mine={mine} book={book} full />

      <div className="section-head">
        <h2>Every day so far</h2>
        <p className="muted small">
          {s.run.wins} won · {s.run.losses} lost. Graded automatically after the games. Tap Today&apos;s pick above for every reason behind it.
        </p>
      </div>
      {s.days.length ? (
        <div className="card ch-list">
          {s.days.map((d) => (
            <div key={d.date} className="ch-row">
              <span className={`ch-day ${d.status}`}>{mark(d.status)}</span>
              <div>
                <div className="small">{formatDay(d.date)}</div>
                <div className="muted small">{d.picks}</div>
              </div>
              <span className="small">
                {d.odds > 0 ? '+' : ''}
                {d.odds}
              </span>
            </div>
          ))}
        </div>
      ) : (
        <div className="empty">The first pick posts around 12:45 PM ET.</div>
      )}
      <p className="muted small">
        Why unders and spreads: a game or team total under can&apos;t be ruined by one player getting hurt, and alternate lines well past the main total
        give room for a hot shooting night. Even so, at {Math.round(s.avgProb * 100)}% a day, 30 straight is about 1 in{' '}
        {Math.round(1 / s.avgProb ** 30).toLocaleString('en-US')}, and the average 30-day ride ends at about {Math.round(expectedRide(s.avgProb, 30) * 100)}% of the
        stake. Bank some at the goals and play only what you can afford to lose. <Link href="/picks">Back to picks</Link>
      </p>
    </div>
  );
}
