import Link from 'next/link';
import { requireAccess } from '@/lib/auth';
import { getChallengeState } from '@/lib/challenge';
import { ChallengeCard } from '@/components/ChallengeCard';
import { expectedRide } from '@/lib/engine/challenge';
import { formatDay } from '@/lib/time';

export const dynamic = 'force-dynamic';

/** The daily Challenge: current run, today's pick, every past day and the rules. */
export default async function ChallengePage() {
  await requireAccess();
  const s = await getChallengeState(365);

  return (
    <div className="stack">
      <div className="section-head">
        <h1>Daily Challenge</h1>
        <p className="muted">
          Each day the engine takes the most likely play it can find near -500: one or two legs, only spreads, moneylines, team or game totals and
          player unders, so an injury can&apos;t sink it. Start with $10, $100 or $1,000, let it ride, and a loss starts a new run.
        </p>
      </div>
      <ChallengeCard run={s.run} today={s.today} days={s.days} avgProb={s.avgProb} full />

      <div className="section-head">
        <h2>Every day</h2>
        <p className="muted small">
          {s.run.wins} won · {s.run.losses} lost. Graded automatically after the games. Voided legs (a player who sits) drop out of that day&apos;s price.
        </p>
      </div>
      {s.days.length ? (
        <div className="card ch-list">
          {s.days.map((d) => (
            <div key={d.date} className="ch-row">
              <span className={`ch-day ${d.status}`}>{d.status === 'won' ? '✓' : d.status === 'lost' ? '✗' : d.status === 'push' ? '–' : '•'}</span>
              <div>
                <div className="small">{formatDay(d.date)}</div>
                <div className="muted small">{d.picks}</div>
              </div>
              <span className="small">{d.odds > 0 ? '+' : ''}{d.odds}</span>
            </div>
          ))}
        </div>
      ) : (
        <div className="empty">The first Challenge pick posts today around 12:40 PM ET.</div>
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
