'use client';
import Link from 'next/link';
import { useState } from 'react';
import type { Sportsbook } from '@/lib/books';
import { STYLE_LABEL, type TicketView } from '@/lib/view';
import { TicketCard } from './TicketCard';

export interface TierInfo {
  key: string;
  label: string;
  legsLabel: string;
  blurb: string;
  empty: string;
}

/**
 * The sport switch and risk-tier tabs. Tiers switch instantly: every tier's tickets arrive with the page, so a tap
 * just shows them (and updates the address so a refresh or share lands on the same tier). Switching sport keeps the
 * tier you're on.
 */
export function TierTabs({
  tiers,
  tickets,
  initial,
  sport,
  sports,
  dayLine,
  prefix,
  book,
}: {
  tiers: TierInfo[];
  tickets: Record<string, TicketView[]>;
  initial: string;
  sport: string;
  sports: { key: string; label: string }[];
  dayLine: string;
  prefix: string;
  book?: Sportsbook | null;
}) {
  const [tier, setTier] = useState(initial);
  const cfg = tiers.find((t) => t.key === tier) ?? tiers[0];
  const list = tickets[cfg.key] ?? [];

  function pick(key: string) {
    setTier(key);
    try {
      window.history.replaceState(window.history.state, '', `/picks?sport=${sport}&tier=${key}`);
    } catch {}
  }

  return (
    <>
      <div className="picks-top">
        <span className="muted small">{dayLine}</span>
        <div className="seg mini">
          {sports.map((s) => (
            <Link key={s.key} href={`/picks?sport=${s.key}&tier=${cfg.key}`} className={s.key === sport ? 'on' : ''} prefetch={false}>
              {s.label}
            </Link>
          ))}
        </div>
      </div>

      <nav className="tier-tabs bleed" aria-label="Risk tier">
        {tiers.map((t) => (
          <button
            key={t.key}
            type="button"
            className={`tier-${t.key} ${t.key === cfg.key ? 'on' : ''}`}
            aria-pressed={t.key === cfg.key}
            onClick={() => pick(t.key)}
          >
            {t.label}
            <small>{t.legsLabel}</small>
          </button>
        ))}
      </nav>

      <p className="muted small">
        {prefix}
        {cfg.blurb}
      </p>

      {list.length ? (
        list.map((t, i) => (
          <TicketCard key={t.id} t={t} title={t.style ? STYLE_LABEL[t.style] : `Ticket ${t.ticketNo}`} collapsible defaultOpen={i === 0} book={book} />
        ))
      ) : (
        <div className="empty">{cfg.empty}</div>
      )}
    </>
  );
}
