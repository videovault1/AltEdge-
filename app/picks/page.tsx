import Link from 'next/link';
import { requireAccess } from '@/lib/auth';
import { getOfficialTickets, getSlateMeta } from '@/lib/db';
import { TIERS, TIER_ORDER } from '@/lib/engine/tiers';
import type { Sport, Tier } from '@/lib/engine/types';
import { ticketFromRow } from '@/lib/view';
import { formatDay } from '@/lib/time';
import { TicketCard } from '@/components/TicketCard';

export const dynamic = 'force-dynamic';

export default async function PicksPage({ searchParams }: { searchParams: Promise<{ sport?: string; tier?: string }> }) {
  await requireAccess();
  const sp = await searchParams;
  const sport: Sport = sp.sport === 'nfl' ? 'nfl' : 'nba';
  const tier: Tier = (TIER_ORDER as string[]).includes(sp.tier ?? '') ? (sp.tier as Tier) : 'safe';
  const meta = await getSlateMeta(sport);
  const rows = meta ? await getOfficialTickets(sport, meta.slateDate) : [];
  const tickets = rows.filter((t) => t.tier === tier).map(ticketFromRow);
  const cfg = TIERS[tier];

  return (
    <div className="stack">
      <div className="seg">
        {(['nba', 'nfl'] as const).map((s) => (
          <Link key={s} href={`/picks?sport=${s}&tier=${tier}`} className={s === sport ? 'on' : ''}>
            {s.toUpperCase()}
          </Link>
        ))}
      </div>

      <div className="tiers">
        {TIER_ORDER.map((t) => (
          <Link key={t} href={`/picks?sport=${sport}&tier=${t}`} className={`tier-pill tier-${t} ${t === tier ? 'on' : ''}`}>
            <strong>{TIERS[t].label}</strong>
            <small>{TIERS[t].legsLabel}</small>
          </Link>
        ))}
      </div>

      <div className="section-head">
        <h2>{cfg.label}</h2>
        <p className="muted">
          {cfg.blurb} {meta ? `${formatDay(meta.slateDate)} · ${meta.events} games analysed.` : ''}
        </p>
      </div>

      {tickets.length ? (
        tickets.map((t) => <TicketCard key={t.id} t={t} />)
      ) : (
        <div className="empty">
          {meta
            ? `No ${cfg.label} tickets cleared the bar today. The engine only issues tickets where every leg shows an edge.`
            : `Today's ${sport.toUpperCase()} picks haven't been generated yet. They post around noon ET on game days.`}
        </div>
      )}

      {meta && meta.notes.length > 0 && (
        <details className="card">
          <summary>What changed today ({meta.notes.length})</summary>
          <ul className="plain">
            {meta.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </details>
      )}

      <p className="muted small">
        Tap any leg for the numbers behind it. Want something different? <Link href="/build">Build your own</Link> or ask the{' '}
        <Link href="/assistant">AI</Link>.
      </p>
    </div>
  );
}
