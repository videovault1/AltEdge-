'use client';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { americanToDecimal, decimalToAmerican } from '@/lib/engine/math';
import { CUSTOM } from '@/lib/engine/challenge';
import { fmtOdds, fmtPct, type LegView } from '@/lib/view';
import { Leg, LegHead } from './TicketCard';

type SportTab = 'all' | 'nba' | 'nfl' | 'nhl';
const TABS: [SportTab, string][] = [
  ['all', 'All'],
  ['nba', 'NBA'],
  ['nfl', 'NFL'],
  ['nhl', 'NHL'],
];

/** The member's own Challenge pick: up to 3 of today's lines, each -500 or shorter, one per game. Tap a line for its reasons. */
export function ChallengeBuilder({ options, bookName, hasPick }: { options: LegView[]; bookName: string | null; hasPick: boolean }) {
  const router = useRouter();
  const [tab, setTab] = useState<SportTab>('all');
  const [picked, setPicked] = useState<LegView[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const shown = useMemo(() => options.filter((l) => tab === 'all' || l.track?.sport === tab), [options, tab]);
  const decimal = picked.reduce((d, l) => d * americanToDecimal(l.price), 1);
  const chance = picked.reduce((p, l) => p * l.modelProb, 1);

  function toggle(l: LegView) {
    setDone(false);
    setErr(null);
    if (picked.some((x) => x.id === l.id)) return setPicked(picked.filter((x) => x.id !== l.id));
    if (picked.some((x) => x.matchup === l.matchup && x.commenceTime === l.commenceTime)) return setErr('One line per game.');
    if (picked.length >= CUSTOM.maxLegs) return setErr(`Up to ${CUSTOM.maxLegs} lines.`);
    setPicked([...picked, l]);
  }

  async function lock() {
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch('/api/challenge/pick', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ legIds: picked.map((l) => l.id) }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error ?? 'Could not save it.');
      setPicked([]);
      setDone(true);
      router.refresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not save it.');
    }
    setBusy(false);
  }

  return (
    <section className="card stack tight" id="mine" aria-label="Your pick today">
      <div>
        <strong>{hasPick ? 'Change today’s pick' : 'Make today’s pick'}</strong>
        <p className="muted small">
          Up to {CUSTOM.maxLegs} lines, each -500 or shorter{bookName ? ` on ${bookName}` : ''}, one per game. Only spreads, moneylines, totals and player
          unders, so an injury can&apos;t sink it. Most likely first; tap a line for why.
        </p>
      </div>
      <div className="seg mini" role="group" aria-label="Sport">
        {TABS.map(([k, label]) => (
          <button key={k} type="button" className={k === tab ? 'on' : ''} onClick={() => setTab(k)}>
            {label}
          </button>
        ))}
      </div>
      {shown.length ? (
        <>
          <LegHead addable />
          <ul className="legs">
            {shown.map((l) => (
              <Leg key={l.id} l={l} action={{ on: picked.some((x) => x.id === l.id), onClick: () => toggle(l) }} />
            ))}
          </ul>
        </>
      ) : (
        <div className="empty">No lines at -500 or shorter{bookName ? ` on ${bookName}` : ''} for games still to start today.</div>
      )}
      {picked.length > 0 && (
        <div className="ch-slip">
          <span>
            {picked.length} line{picked.length === 1 ? '' : 's'} · <strong>{fmtOdds(decimalToAmerican(decimal))}</strong> · hit chance {fmtPct(chance)}
          </span>
          <button type="button" className="btn primary small" disabled={busy} onClick={lock}>
            {busy ? 'Saving…' : hasPick ? 'Replace today’s pick' : 'Lock in today’s pick'}
          </button>
        </div>
      )}
      {done && <p className="tracked">Saved. It grades itself after the games.</p>}
      {err && <p className="notice small">{err}</p>}
    </section>
  );
}
