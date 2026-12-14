import Link from 'next/link';
import { requireAccess } from '@/lib/auth';
import { getChallengeState, getCustomOptions, getMyChallenge } from '@/lib/challenge';
import { ChallengeCard } from '@/components/ChallengeCard';
import { ChallengeBuilder } from '@/components/ChallengeBuilder';
import { BookPicker } from '@/components/BookPicker';
import { bookByKey } from '@/lib/books';
import { expectedRide } from '@/lib/engine/challenge';
import { formatDay, etDate } from '@/lib/time';
import { legFromCandidate, notStarted } from '@/lib/view';

export const dynamic = 'force-dynamic';

const mark = (s: string) => (s === 'won' ? '✓' : s === 'lost' ? '✗' : s === 'push' ? '–' : '•');

/** The daily Challenge: today's pick, the member's own run (or their own picks), every day so far and the rules. */
export default async function ChallengePage() {
  const v = await requireAccess();
  const book = bookByKey(v.profile.sportsbook);
  const [s, mine] = await Promise.all([getChallengeState(365), getMyChallenge(v.userId)]);
  const canPick = !!mine && mine.mode === 'custom' && mine.run.status === 'active' && mine.startedOn <= etDate() && (!mine.today || notStarted(mine.today));
  const options = canPick ? (await getCustomOptions(book)).map(legFromCandidate) : [];
  const runDays = mine?.mode === 'custom' ? mine.days : [];

  return (
    <div className="stack">
      <div className="section-head">
        <h1>Daily Challenge</h1>
        <p className="muted">
          Tap Start now with $10, $100 or $1,000. Follow the daily pick (the most likely play near -500, one or two lines) or make your own (up to three
          lines, each -500 or shorter). Winnings ride day to day; a loss ends the run and stays on your card until you start again.
        </p>
      </div>
      <BookPicker value={book?.key ?? null} compact />
      <ChallengeCard tally={s} today={s.today} mine={mine} book={book} full />
      {canPick && <ChallengeBuilder options={options} bookName={book?.name ?? null} hasPick={!!mine?.today} />}

      {runDays.length > 0 && (
        <>
          <div className="section-head">
            <h2>Your picks</h2>
          </div>
          <div className="card ch-list">
            {runDays.map((d) => (
              <div key={d.date} className="ch-row">
                <span className={`ch-day ${d.status}`}>{mark(d.status)}</span>
                <div>
                  <div className="small">{formatDay(d.date)}</div>
                  <div className="muted small">{d.picks}</div>
                </div>
                <span className="small">{d.odds > 0 ? '+' : ''}{d.odds}</span>
              </div>
            ))}
          </div>
        </>
      )}

      <div className="section-head">
        <h2>The daily pick, every day</h2>
        <p className="muted small">
          {s.run.wins} won · {s.run.losses} lost. Graded automatically after the games. Voided legs (a player who sits) drop out of that day&apos;s price.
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
              <span className="small">{d.odds > 0 ? '+' : ''}{d.odds}</span>
            </div>
          ))}
        </div>
      ) : (
        <div className="empty">The first daily pick posts around 12:40 PM ET.</div>
      )}
      <p className="muted small">
        Long runs are hard on purpose: even at 85% a day, 30 straight wins happens less than 1% of the time. Letting it ride also compounds the
        book&apos;s cut: at {Math.round(s.avgProb * 100)}% a day, the average 30-day ride ends at about {Math.round(expectedRide(s.avgProb, 30) * 100)}% of
        the stake. Treat it as a challenge, not a plan, bank some at the goals, and play only what you can afford to lose.{' '}
        <Link href="/picks">Back to picks</Link>
      </p>
    </div>
  );
}
