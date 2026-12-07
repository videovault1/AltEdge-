import Link from 'next/link';
import { getRecentOfficial, getRecord } from '@/lib/db';
import { TIERS } from '@/lib/engine/tiers';
import type { Tier } from '@/lib/engine/types';
import { ticketFromRow } from '@/lib/view';
import { TicketCard } from '@/components/TicketCard';
import { RecordLineCard } from '@/components/RecordLine';
import { APP_NAME } from '@/lib/config';

export const dynamic = 'force-dynamic';
export const metadata = { title: `Official record · ${APP_NAME}` };

/** Public: the official picks' record, graded automatically. Today's open picks stay members-only. */
export default async function ResultsPage() {
  const [rec, recent] = await Promise.all([getRecord(), getRecentOfficial(20)]);
  return (
    <div className="stack">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/brand/logo.webp" alt={APP_NAME} className="hero-logo" />
      <div className="section-head">
        <h1>Official record</h1>
        <p className="muted">Every official ticket, graded automatically after the games. Nothing deleted. 1 unit per ticket.</p>
      </div>
      <div className="rec-grid">
        {rec.byTier.map((r) => (
          <RecordLineCard key={r.key} r={r} label={TIERS[r.key as Tier].label} />
        ))}
      </div>
      <RecordLineCard r={rec.officialTotal} label="All official" />
      <p className="muted small">
        Model-line legs are graded at their posted target price. <Link href="/login">Get today&apos;s picks</Link>
      </p>
      {recent.map((t) => (
        <TicketCard key={t.id} t={ticketFromRow(t)} title={`${TIERS[t.tier].label} #${t.ticket_no} · ${t.sport.toUpperCase()} · ${t.slate_date}`} />
      ))}
    </div>
  );
}
