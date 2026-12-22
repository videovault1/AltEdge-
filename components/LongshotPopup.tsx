'use client';
import { useEffect, useState } from 'react';
import type { Sportsbook } from '@/lib/books';
import { fmtOdds, type TicketView } from '@/lib/view';
import { TicketCard } from './TicketCard';

const SEEN_KEY = 'altedge:longshot-seen';
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const money = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;

/**
 * Plus Money Play: a button on Picks that opens today's 4-6 leg, +5000-or-more ticket in a sheet, and opens it once
 * by itself the first time a member visits after it posts.
 */
export function LongshotPopup({ play, book }: { play: TicketView | null; book?: Sportsbook | null }) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!play) return;
    try {
      if (localStorage.getItem(SEEN_KEY) !== todayET()) {
        setOpen(true);
        localStorage.setItem(SEEN_KEY, todayET());
      }
    } catch {}
  }, [play]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('keydown', onKey);
    document.body.classList.add('sheet-open');
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.classList.remove('sheet-open');
    };
  }, [open]);

  if (!play) return null;
  const oneIn = Math.max(2, Math.round(1 / Math.max(play.modelProb, 1e-4)));
  const settled = play.status && play.status !== 'pending';

  return (
    <>
      <button type="button" className="ls-chip" onClick={() => setOpen(true)} aria-haspopup="dialog">
        <span className="ls-chip-dot" aria-hidden />
        Plus Money Play
        <strong>{fmtOdds(play.americanOdds)}</strong>
        {settled && <span className={`badge badge-${play.status}`}>{play.status?.toUpperCase()}</span>}
      </button>

      {open && (
        <div className="sheet-backdrop" role="presentation" onClick={() => setOpen(false)}>
          <div className="sheet" role="dialog" aria-modal="true" aria-label="Plus Money Play" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-grip" aria-hidden />
            <div className="row between">
              <span className="eyebrow">Plus Money Play</span>
              <button type="button" className="icon-btn" onClick={() => setOpen(false)} aria-label="Close">
                ✕
              </button>
            </div>
            <div className="ls-hero">
              <strong>{fmtOdds(play.americanOdds)}</strong>
              <span>
                {play.legs.length} legs · $10 pays {money(10 * play.decimalOdds)} · about 1 in {oneIn.toLocaleString('en-US')}
              </span>
            </div>
            {play.summary && (
              <div className="ch-why">
                <span className="eyebrow">Why it has a chance</span>
                <p>{play.summary}</p>
              </div>
            )}
            <TicketCard t={{ ...play, summary: undefined }} title="The legs" book={book} />
            <p className="muted small">
              Long shots lose most days, even good ones. Every leg here is one we think is at least fairly priced; play small and only what you can
              afford to lose.
            </p>
          </div>
        </div>
      )}
    </>
  );
}
