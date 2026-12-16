'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { CHALLENGE, goalAmount, oneIn, type ChallengeDay, type ChallengeRun, type MemberRun } from '@/lib/engine/challenge';
import type { Sportsbook } from '@/lib/books';
import { formatDay } from '@/lib/time';
import type { TicketView } from '@/lib/view';
import { TicketCard } from './TicketCard';

const money = (n: number) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const STAKE_KEY = 'altedge:challenge-stake';
export type LadderKind = 'daily' | 'nba';

/** The two daily ladders: the Daily Challenge (any sport) and the NBA Unders Ladder. */
const LADDER: Record<LadderKind, { title: string; tagline: string; icon: string; posts: string; href: string; openKey: string; follow: string; rule: string }> = {
  daily: {
    title: 'Daily Challenge',
    tagline: 'The safest play near -500, every day',
    icon: '🏆',
    posts: '12:40 PM ET, after the NBA, NFL and NHL runs',
    href: '/challenge',
    openKey: 'altedge:challenge-open',
    follow: 'Following the daily pick',
    rule: 'Ride the safest play near -500 each day (1–2 lines).',
  },
  nba: {
    title: 'NBA Unders Ladder',
    tagline: 'NBA game and team unders, plus spreads, near -500',
    icon: '🏀',
    posts: '12:45 PM ET, after the NBA run',
    href: '/challenge/nba',
    openKey: 'altedge:ladder-nba-open',
    follow: 'Following the NBA ladder',
    rule: 'Ride one NBA pick near -500 each day: a game total under, a team total under or a spread (1–2 lines, no player props).',
  },
};

type Day = Pick<ChallengeDay, 'date' | 'status'> & { picks?: string };

/** A member's run, as the server reads it (lib/challenge MyChallenge). */
export interface MyRunView {
  runId: string;
  mode: 'daily' | 'custom';
  stake: number;
  startedOn: string;
  run: MemberRun;
  days: Day[];
  today: TicketView | null;
}

function DayChips({ days }: { days: Day[] }) {
  return (
    <>
      {days.map((d) => (
        <span key={d.date} className={`ch-day ${d.status}`} title={`${d.date}: ${d.status}${d.picks ? ` · ${d.picks}` : ''}`}>
          {d.status === 'won' ? '✓' : d.status === 'lost' ? '✗' : d.status === 'push' ? '–' : '•'}
        </span>
      ))}
    </>
  );
}

/**
 * The daily Challenge: the day's safest play near -500 (with its reasons), the member's own run from the day
 * they tap Start now, and the daily pick's own tally. A lost run stays on screen, loss and all, until restarted.
 */
export function ChallengeCard({
  tally,
  today,
  mine,
  book,
  full = false,
  kind = 'daily',
}: {
  tally: { run: ChallengeRun; days: Day[]; avgProb: number };
  today: TicketView | null;
  mine: MyRunView | null;
  book?: Sportsbook | null;
  full?: boolean;
  kind?: LadderKind;
}) {
  const L = LADDER[kind];
  const OPEN_KEY = L.openKey;
  const recent = tally.days.slice(0, 14).reverse();
  const p = tally.avgProb;
  // On the home screen it starts as one line; tap to open (remembered on this device).
  const [open, setOpen] = useState(full);
  useEffect(() => {
    if (full) return;
    try {
      if (localStorage.getItem(OPEN_KEY) === '1') setOpen(true);
    } catch {}
  }, [full]);
  function toggle() {
    setOpen(!open);
    try {
      localStorage.setItem(OPEN_KEY, open ? '0' : '1');
    } catch {}
  }

  if (!open) {
    const status = !mine
      ? 'Start now'
      : mine.run.status === 'lost'
        ? 'Run over'
        : `${mine.run.streak} straight · ${money(mine.stake * mine.run.multiplier)}`;
    const pick = today ? `${today.legs.map((l) => l.selection).join(' + ')} (${today.americanOdds > 0 ? '+' : ''}${today.americanOdds})` : `posts ~${L.posts.split(',')[0]}`;
    return (
      <section className="card challenge ch-mini" aria-label={L.title} id={kind === 'daily' ? 'challenge' : `ladder-${kind}`}>
        <button type="button" className="sl-toggle" onClick={toggle} aria-expanded={false}>
          <span className="sl-flame" aria-hidden>
            {L.icon}
          </span>
          <span className="grow ch-mini-text">
            <strong>{L.title}</strong>
            <span className={`ch-mini-status ${mine?.run.status === 'lost' ? 'lost' : ''}`}> · {status}</span>
            <span className="muted small ch-mini-pick">Today: {pick}</span>
          </span>
          <span className="sl-chev" aria-hidden>
            ▾
          </span>
        </button>
      </section>
    );
  }

  return (
    <section className="card challenge stack tight" aria-label={L.title} id={kind === 'daily' ? 'challenge' : `ladder-${kind}`}>
      {!full && (
        <button type="button" className="sl-toggle" onClick={toggle} aria-expanded>
          <span className="sl-flame" aria-hidden>
            {L.icon}
          </span>
          <span className="grow">
            <strong>{L.title}</strong>
          </span>
          <span className="sl-chev" aria-hidden>
            ▴
          </span>
        </button>
      )}
      <div className="row between wrap">
        <div>
          <div className="eyebrow">{L.title}</div>
          <strong>{L.tagline}</strong>
        </div>
        {tally.run.wins + tally.run.losses > 0 && (
          <span className="muted small">
            Daily pick: {tally.run.wins}–{tally.run.losses}
          </span>
        )}
      </div>

      {today ? (
        <>
          {today.summary && (
            <div className="ch-why">
              <span className="eyebrow">Why this one</span>
              <p>{today.summary}</p>
            </div>
          )}
          <TicketCard t={{ ...today, summary: undefined }} title="Today's pick" collapsible defaultOpen={full || !mine || mine.mode === 'daily'} book={book} />
        </>
      ) : (
        <p className="muted small">Today&apos;s pick posts around {L.posts}.</p>
      )}

      <MyRun mine={mine} book={book} full={full} kind={kind} />

      {recent.length > 0 && (
        <div className="ch-days" aria-label="Daily pick, recent days">
          <span className="muted small">Daily pick:</span>
          <DayChips days={recent} />
          {tally.run.best > 0 && <span className="muted small">Best run {tally.run.best}</span>}
        </div>
      )}

      <p className="muted small">
        At about {Math.round(p * 100)}% a day, 10 straight happens about 1 in {oneIn(p, 10)} runs, 20 about 1 in {oneIn(p, 20)}, 30 about 1 in {oneIn(p, 30)}.
      </p>
      {!full && (
        <Link className="small" href={L.href}>
          {kind === 'daily' ? 'History, rules and your own picks ›' : 'Every day so far and the rules ›'}
        </Link>
      )}
    </section>
  );
}

function MyRun({ mine, book, full, kind }: { mine: MyRunView | null; book?: Sportsbook | null; full: boolean; kind: LadderKind }) {
  const [restarting, setRestarting] = useState(false);
  if (!mine) return <StartPanel title="Start your run" kind={kind} />;

  const { run, stake } = mine;
  const modeLabel = mine.mode === 'daily' ? LADDER[kind].follow : 'Your own picks';
  const runDays = mine.days.slice(0, 30).reverse();

  if (run.status === 'lost') {
    const lostDay = mine.days.find((d) => d.date === run.lostOn);
    return (
      <div className="ch-mine stack tight">
        <div className="ch-lost">
          <strong>Run over: lost {run.lostOn ? formatDay(run.lostOn) : ''}</strong>
          <span>
            {run.streak} win{run.streak === 1 ? '' : 's'} before it. {money(stake)}
            {run.streak ? ` had grown to ${money(stake * run.multiplier)}` : ''} and it&apos;s gone.
          </span>
          {lostDay?.picks && <span className="muted small">Lost on: {lostDay.picks}</span>}
        </div>
        <div className="ch-days">
          <DayChips days={runDays} />
        </div>
        <StartPanel title="Start a new run" defaultMode={mine.mode} defaultStake={stake} kind={kind} />
      </div>
    );
  }

  const notYet = mine.startedOn > todayET();
  const reached = [...CHALLENGE.goals].reverse().find((g) => run.streak >= g);
  return (
    <div className="ch-mine stack tight">
      <div className="row between wrap">
        <span className="small">
          <strong>Your run</strong> · {modeLabel}
        </span>
        <span className="muted small">{notYet ? 'Starts tomorrow' : `Since ${formatDay(mine.startedOn)}`}</span>
      </div>
      <div className="ch-run">
        <div className="ch-streak">
          {run.streak ? (
            <>
              <strong>{run.streak}</strong> straight win{run.streak === 1 ? '' : 's'}
            </>
          ) : (
            'Day 1'
          )}
        </div>
        <div className="ch-amount">
          {money(stake)} → <strong>{money(stake * run.multiplier)}</strong>
        </div>
      </div>
      <div className="ch-goals">
        {CHALLENGE.goals.map((g) => {
          const done = run.streak >= g;
          const pace = stake * run.multiplier * CHALLENGE.dailyDecimal ** Math.max(0, g - run.streak);
          return (
            <div key={g} className={`ch-goal ${done ? 'done' : ''}`}>
              <span>{g} days</span>
              <strong>{money(goalAmount(stake, g))}</strong>
              <div className="bar" aria-hidden>
                <i style={{ width: `${Math.min(100, (run.streak / g) * 100)}%` }} />
              </div>
              <small>{done ? 'Reached' : run.streak ? `On pace: ${money(pace)}` : `${g} straight at -500`}</small>
            </div>
          );
        })}
      </div>
      {reached && <p className="ch-bank small">{reached}-day goal reached. Think about banking some of it: any day can end a run.</p>}

      {mine.mode === 'custom' &&
        (mine.today ? (
          <TicketCard t={mine.today} title="Your pick today" collapsible defaultOpen={false} book={book} />
        ) : notYet ? null : full ? (
          <p className="muted small">Make today&apos;s pick below: up to 3 lines, each -500 or shorter.</p>
        ) : (
          <Link className="btn small" href="/challenge#mine">
            Make today&apos;s pick
          </Link>
        ))}
      {runDays.length > 0 && (
        <div className="ch-days">
          <DayChips days={runDays} />
        </div>
      )}

      {restarting ? (
        <StartPanel title="Start over" defaultMode={mine.mode} defaultStake={stake} onCancel={() => setRestarting(false)} kind={kind} />
      ) : (
        <button type="button" className="link small" onClick={() => setRestarting(true)}>
          Start over
        </button>
      )}
    </div>
  );
}

function todayET(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

/** Pick a starting amount and how to play, then Start now. The run counts from today's pick if it can still be bet. */
function StartPanel({
  title,
  defaultMode = 'daily',
  defaultStake,
  onCancel,
  kind = 'daily',
}: {
  title: string;
  defaultMode?: 'daily' | 'custom';
  defaultStake?: number;
  onCancel?: () => void;
  kind?: LadderKind;
}) {
  const router = useRouter();
  const [stake, setStake] = useState<number>(defaultStake ?? CHALLENGE.stakes[0]);
  const [mode, setMode] = useState<'daily' | 'custom'>(defaultMode);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (defaultStake) return;
    try {
      const saved = Number(localStorage.getItem(STAKE_KEY));
      if ((CHALLENGE.stakes as readonly number[]).includes(saved)) setStake(saved);
    } catch {}
  }, [defaultStake]);

  async function start() {
    setBusy(true);
    setErr(null);
    try {
      localStorage.setItem(STAKE_KEY, String(stake));
    } catch {}
    try {
      const res = await fetch('/api/challenge/start', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode: kind === 'daily' ? mode : 'daily', stake, ladder: kind }) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error ?? 'Could not start it.');
      onCancel?.();
      router.refresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not start it.');
    }
    setBusy(false);
  }

  return (
    <div className="ch-start stack tight">
      <strong className="small">{title}</strong>
      <div className="row wrap">
        <div className="seg mini" role="group" aria-label="Starting amount">
          {CHALLENGE.stakes.map((s) => (
            <button key={s} type="button" className={s === stake ? 'on' : ''} onClick={() => setStake(s)}>
              ${s.toLocaleString('en-US')}
            </button>
          ))}
        </div>
        {kind === 'daily' && (
          <div className="seg mini" role="group" aria-label="How to play">
            <button type="button" className={mode === 'daily' ? 'on' : ''} onClick={() => setMode('daily')}>
              Daily pick
            </button>
            <button type="button" className={mode === 'custom' ? 'on' : ''} onClick={() => setMode('custom')}>
              My own picks
            </button>
          </div>
        )}
      </div>
      <span className="muted small">
        {kind !== 'daily' || mode === 'daily' ? LADDER[kind].rule : 'Pick your own each day: up to 3 lines, each -500 or shorter, no player overs.'}{' '}
        Goals: {money(goalAmount(stake, 10))} at 10 days, {money(goalAmount(stake, 20))} at 20, {money(goalAmount(stake, 30))} at 30.
      </span>
      <div className="row wrap">
        <button type="button" className="btn primary small" disabled={busy} onClick={start}>
          {busy ? 'Starting…' : 'Start now'}
        </button>
        {onCancel && (
          <button type="button" className="link small" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
      {err && <p className="notice small">{err}</p>}
    </div>
  );
}
