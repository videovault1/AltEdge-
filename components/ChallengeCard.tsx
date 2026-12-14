'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { CHALLENGE, goalAmount, oneIn, onPace, type ChallengeDay, type ChallengeRun } from '@/lib/engine/challenge';
import type { TicketView } from '@/lib/view';
import { TicketCard } from './TicketCard';

const money = (n: number) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const STAKE_KEY = 'altedge:challenge-stake';

/**
 * The daily Challenge: the safest play near -500 each day, winnings riding until a loss.
 * Shows the current run, what $10 / $100 / $1,000 has become, the 10 / 20 / 30-day goals and today's pick.
 */
export function ChallengeCard({
  run,
  today,
  days,
  avgProb,
  full = false,
}: {
  run: ChallengeRun;
  today: TicketView | null;
  days: Pick<ChallengeDay, 'date' | 'status'>[];
  avgProb: number;
  full?: boolean;
}) {
  const [stake, setStake] = useState<number>(CHALLENGE.stakes[0]);
  useEffect(() => {
    try {
      const saved = Number(localStorage.getItem(STAKE_KEY));
      if ((CHALLENGE.stakes as readonly number[]).includes(saved)) setStake(saved);
    } catch {}
  }, []);
  const choose = (s: number) => {
    setStake(s);
    try {
      localStorage.setItem(STAKE_KEY, String(s));
    } catch {}
  };

  const recent = days.slice(0, 14).reverse();
  const reached = [...CHALLENGE.goals].reverse().find((g) => run.streak >= g);
  return (
    <section className="card challenge stack tight" aria-label="Daily Challenge">
      <div className="row between wrap">
        <div>
          <div className="eyebrow">Daily Challenge</div>
          <strong>The safest play near -500, every day</strong>
        </div>
        <div className="seg mini" role="group" aria-label="Starting amount">
          {CHALLENGE.stakes.map((s) => (
            <button key={s} type="button" className={s === stake ? 'on' : ''} onClick={() => choose(s)}>
              ${s.toLocaleString('en-US')}
            </button>
          ))}
        </div>
      </div>

      <div className="ch-run">
        <div className="ch-streak">
          {run.streak ? (
            <>
              <strong>{run.streak}</strong> straight win{run.streak === 1 ? '' : 's'}
            </>
          ) : (
            'New run: day 1'
          )}
        </div>
        <div className="ch-amount">
          {money(stake)} → <strong>{money(stake * run.multiplier)}</strong>
        </div>
      </div>

      <div className="ch-goals">
        {CHALLENGE.goals.map((g) => {
          const done = run.streak >= g;
          return (
            <div key={g} className={`ch-goal ${done ? 'done' : ''}`}>
              <span>{g} days</span>
              <strong>{money(goalAmount(stake, g))}</strong>
              <div className="bar" aria-hidden>
                <i style={{ width: `${Math.min(100, (run.streak / g) * 100)}%` }} />
              </div>
              <small>{done ? 'Reached' : run.streak ? `On pace: ${money(onPace(stake, run, g))}` : `${g} straight at -500`}</small>
            </div>
          );
        })}
      </div>

      {reached && (
        <p className="ch-bank small">
          {reached}-day goal reached. Think about banking some of it: any day can end a run.
        </p>
      )}

      {today ? (
        <TicketCard t={today} title="Today's pick" collapsible defaultOpen={full} />
      ) : (
        <p className="muted small">Today&apos;s pick posts around 12:40 PM ET, after the NBA, NFL and NHL runs.</p>
      )}

      {recent.length > 0 && (
        <div className="ch-days" aria-label="Recent days">
          {recent.map((d) => (
            <span key={d.date} className={`ch-day ${d.status}`} title={`${d.date}: ${d.status}`}>
              {d.status === 'won' ? '✓' : d.status === 'lost' ? '✗' : d.status === 'push' ? '–' : '•'}
            </span>
          ))}
          {run.best > 0 && <span className="muted small">Best run: {run.best}</span>}
        </div>
      )}

      <p className="muted small">
        One or two legs a day, no player overs (an injury can&apos;t sink it). Winnings ride; a loss starts a new run. At about{' '}
        {Math.round(avgProb * 100)}% a day, 10 straight happens about 1 in {oneIn(avgProb, 10)} runs, 20 about 1 in {oneIn(avgProb, 20)}, 30 about 1 in{' '}
        {oneIn(avgProb, 30)}.
      </p>
      {!full && (
        <Link className="small" href="/challenge">
          History and rules ›
        </Link>
      )}
    </section>
  );
}
