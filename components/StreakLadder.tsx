'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { sideText, STAT_LABELS } from '@/lib/engine/types';
import { fmtOdds, fmtPct, type LegView } from '@/lib/view';

type Sport = 'nba' | 'nfl' | 'nhl' | 'mix';
const SPORTS: [Sport, string][] = [
  ['nba', 'NBA'],
  ['nfl', 'NFL'],
  ['nhl', 'NHL'],
  ['mix', 'All'],
];
export const STREAK_LENGTHS = [3, 5, 10, 15, 20] as const;
const OPEN_KEY = 'altedge:streak-ladder-open';

interface Item {
  key: string;
  subject: string;
  statKey: string;
  side: string;
  streak: number;
  matchup: string;
  best: LegView;
  safest: LegView;
}

/** Home-screen toggle: tap to open live streaks, filtered by length (3+ to 20+), sport and side. */
export function StreakLadder({ initialSport = 'nba' }: { initialSport?: string }) {
  const [open, setOpen] = useState(false);
  const [sport, setSport] = useState<Sport>((['nba', 'nfl', 'nhl', 'mix'] as string[]).includes(initialSport) ? (initialSport as Sport) : 'nba');
  const [min, setMin] = useState<number>(5);
  const [side, setSide] = useState<'any' | 'Over' | 'Under'>('any');
  const [items, setItems] = useState<Item[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const req = useRef(0);

  useEffect(() => {
    try {
      if (localStorage.getItem(OPEN_KEY) === '1') setOpen(true);
    } catch {}
  }, []);
  function toggle() {
    const next = !open;
    setOpen(next);
    try {
      localStorage.setItem(OPEN_KEY, next ? '1' : '0');
    } catch {}
  }

  useEffect(() => {
    if (!open) return;
    const id = (req.current ?? 0) + 1;
    req.current = id;
    setBusy(true);
    setErr(null);
    const q = encodeURIComponent(JSON.stringify({ minStreak: min, side: side === 'any' ? undefined : side }));
    fetch(`/api/lines?sport=${sport}&mode=streaks&sort=streak&q=${q}`)
      .then((r) => r.json().then((d) => ({ ok: r.ok, d })))
      .then(({ ok, d }) => {
        if (id !== req.current) return;
        if (!ok) setErr(d.error ?? 'Could not load streaks');
        else setItems(d.items ?? []);
      })
      .catch(() => id === req.current && setErr('Network error'))
      .finally(() => id === req.current && setBusy(false));
  }, [open, sport, min, side]);

  return (
    <section className={`card streak-ladder ${open ? 'open' : ''}`} aria-label="Streak ladder">
      <button type="button" className="sl-toggle" onClick={toggle} aria-expanded={open}>
        <span className="sl-flame" aria-hidden>
          🔥
        </span>
        <span className="grow">
          <strong>Streak ladder</strong>
          <span className="muted small"> · lines hitting {min}+ in a row</span>
        </span>
        <span className="sl-chev" aria-hidden>
          {open ? '▴' : '▾'}
        </span>
      </button>
      {open && (
        <div className="stack tight">
          <div className="seg mini" role="group" aria-label="Streak length">
            {STREAK_LENGTHS.map((n) => (
              <button key={n} type="button" className={n === min ? 'on' : ''} onClick={() => setMin(n)}>
                {n}+
              </button>
            ))}
          </div>
          <div className="row wrap">
            <div className="seg mini" role="group" aria-label="Sport">
              {SPORTS.map(([k, label]) => (
                <button key={k} type="button" className={k === sport ? 'on' : ''} onClick={() => setSport(k)}>
                  {label}
                </button>
              ))}
            </div>
            <div className="seg mini" role="group" aria-label="Side">
              {(
                [
                  ['any', 'All'],
                  ['Over', 'Overs'],
                  ['Under', 'Unders'],
                ] as const
              ).map(([k, label]) => (
                <button key={k} type="button" className={k === side ? 'on' : ''} onClick={() => setSide(k)}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          {err && <p className="notice small">{err}</p>}
          {items && items.length === 0 && !busy && <div className="empty small">No live {min}+ streaks with these filters right now.</div>}
          <div className={`sl-list ${busy ? 'dim' : ''}`}>
            {(items ?? []).slice(0, 15).map((s) => {
              const sideWord = sideText(s.statKey, s.side as 'Over' | 'Under');
              return (
                <div key={s.key} className="sl-row">
                  <span className="streak-count">
                    {s.streak}
                    <small>straight</small>
                  </span>
                  <div className="grow">
                    <strong>{s.subject === 'Game' ? s.matchup : s.subject}</strong>
                    <div className="muted small">
                      {STAT_LABELS[s.statKey] ?? s.statKey}
                      {sideWord ? ` ${sideWord}` : ''} · {s.matchup}
                    </div>
                    <div className="small">
                      {s.best.selection} <strong>{fmtOdds(s.best.price)}</strong> · {fmtPct(s.best.modelProb)} to hit
                      {s.safest.id !== s.best.id && (
                        <span className="muted">
                          {' '}
                          · safest {s.safest.selection} {fmtOdds(s.safest.price)}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          <Link className="btn small" href={`/streaks?sport=${sport}&min=${min}`}>
            {items && items.length > 15 ? `See all ${items.length} streaks` : 'Open the full streak board'} ›
          </Link>
        </div>
      )}
    </section>
  );
}
