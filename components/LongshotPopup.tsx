'use client';
import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Sportsbook } from '@/lib/books';
import { fmtOdds, type TicketView } from '@/lib/view';
import { TicketCard } from './TicketCard';

const SEEN_KEY = 'altedge:longshot-seen';
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const money = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;

/**
 * Plus Money Play: a button on Picks that opens today's 4-6 leg, +5000-or-more ticket in a bottom sheet, and opens it
 * once by itself the first time a member visits after it posts. The sheet is rendered straight into <body> so no
 * styled parent can trap or hide it, and it closes by the X, the Close button, the backdrop or Escape.
 */
export function LongshotPopup({ play, book }: { play: TicketView | null; book?: Sportsbook | null }) {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const close = useCallback(() => setOpen(false), []);

  useEffect(() => setMounted(true), []);

  // Open once a day by itself.
  useEffect(() => {
    if (!play) return;
    try {
      if (localStorage.getItem(SEEN_KEY) !== todayET()) {
        localStorage.setItem(SEEN_KEY, todayET());
        setOpen(true);
      }
    } catch {}
  }, [play]);

  // While open: Escape closes it and the page behind doesn't scroll (always undone on close).
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [open, close]);

  if (!play) return null;
  const oneIn = Math.max(2, Math.round(1 / Math.max(play.modelProb, 1e-4)));
  const settled = play.status && play.status !== 'pending';

  const sheet = (
    <div className="sheet-backdrop" role="presentation" onClick={close}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label="Plus Money Play" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <span className="eyebrow">Plus Money Play</span>
          <button type="button" className="icon-btn" onClick={close} aria-label="Close">
            ✕
          </button>
        </div>
        <div className="sheet-body">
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
            Long shots lose most days, even good ones. Every leg here is one we think is at least fairly priced; play small and only what you can afford
            to lose.
          </p>
          <button type="button" className="btn" onClick={close}>
            Close
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <>
      <button type="button" className="ls-chip" onClick={() => setOpen(true)} aria-haspopup="dialog">
        <span className="ls-chip-dot" aria-hidden />
        Plus Money Play
        <strong>{fmtOdds(play.americanOdds)}</strong>
        {settled && <span className={`badge badge-${play.status}`}>{play.status?.toUpperCase()}</span>}
      </button>
      {open && mounted && createPortal(sheet, document.body)}
    </>
  );
}
