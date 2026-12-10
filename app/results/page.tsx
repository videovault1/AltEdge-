import Link from 'next/link';
import { getOfficialHistory, getRecord, type ResultFilter } from '@/lib/db';
import { TIERS, TIER_ORDER } from '@/lib/engine/tiers';
import type { SlateSport, Tier } from '@/lib/engine/types';
import { ticketFromRow } from '@/lib/view';
import { TicketCard } from '@/components/TicketCard';
import { RecordLineCard } from '@/components/RecordLine';
import { APP_NAME } from '@/lib/config';

export const dynamic = 'force-dynamic';
export const metadata = { title: `Official record · ${APP_NAME}` };

type Search = { tier?: string; result?: string; sport?: string; page?: string };

const RESULTS: { key?: ResultFilter; label: string }[] = [
  { label: 'All' },
  { key: 'won', label: 'Wins' },
  { key: 'lost', label: 'Losses' },
  { key: 'push', label: 'Pushes' },
];
const SPORTS: { key?: SlateSport; label: string }[] = [
  { label: 'All' },
  { key: 'nba', label: 'NBA' },
  { key: 'nfl', label: 'NFL' },
  { key: 'nhl', label: 'NHL' },
  { key: 'mix', label: 'Mix' },
];

/** Public: the official picks' record and every graded ticket behind it. Today's open picks stay members-only. */
export default async function ResultsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = await searchParams;
  const tier = TIER_ORDER.includes(sp.tier as Tier) ? (sp.tier as Tier) : undefined;
  const result = RESULTS.some((r) => r.key === sp.result) ? (sp.result as ResultFilter) : undefined;
  const sport = SPORTS.some((x) => x.key === sp.sport) ? (sp.sport as SlateSport) : undefined;
  const page = Math.max(0, Number(sp.page) || 0);

  const [rec, hist] = await Promise.all([getRecord(), getOfficialHistory({ tier, result, sport, page })]);

  const url = (next: Partial<Record<keyof Search, string | undefined>>) => {
    const p = new URLSearchParams();
    const merged = { tier, result, sport, ...next };
    for (const [k, v] of Object.entries(merged)) if (v) p.set(k, v);
    const qs = p.toString();
    return `/results${qs ? `?${qs}` : ''}#history`;
  };

  const heading = [tier ? TIERS[tier].label : 'All tiers', sport && SPORTS.find((x) => x.key === sport)?.label, result ? RESULTS.find((r) => r.key === result)!.label.toLowerCase() : null]
    .filter(Boolean)
    .join(' · ');

  return (
    <div className="stack">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/brand/logo.webp" alt={APP_NAME} className="hero-logo" />
      <div className="section-head">
        <h1>Official record</h1>
        <p className="muted">Every official ticket, graded automatically after the games. Nothing deleted. 1 unit per ticket. Tap a tier to see its picks.</p>
      </div>
      <div className="rec-grid">
        {rec.byTier.map((r) => (
          <RecordLineCard
            key={r.key}
            r={r}
            label={TIERS[r.key as Tier].label}
            href={url({ tier: tier === r.key ? undefined : r.key, page: undefined })}
            active={tier === r.key}
          />
        ))}
      </div>
      <RecordLineCard r={rec.officialTotal} label="All official" href={url({ tier: undefined, page: undefined })} active={!tier} />
      <p className="muted small">
        Model-line legs are graded at their posted target price. <Link href="/login">Get today&apos;s picks</Link>
      </p>

      <div className="section-head" id="history">
        <h2>{heading}</h2>
      </div>
      <div className="tabs">
        {RESULTS.map((r) => (
          <Link key={r.label} href={url({ result: r.key, page: undefined })} className={`tab ${result === r.key ? 'on' : ''}`}>
            {r.label}
          </Link>
        ))}
      </div>
      <div className="tabs">
        {SPORTS.map((s) => (
          <Link key={s.label} href={url({ sport: s.key, page: undefined })} className={`tab ${sport === s.key ? 'on' : ''}`}>
            {s.label}
          </Link>
        ))}
      </div>

      {hist.rows.length === 0 && (
        <p className="muted">{page > 0 ? 'No more graded tickets.' : 'No graded tickets here yet. Tickets show up once their games finish.'}</p>
      )}
      {hist.rows.map((t) => (
        <TicketCard key={t.id} t={ticketFromRow(t)} title={`${TIERS[t.tier].label} #${t.ticket_no} · ${t.sport.toUpperCase()} · ${t.slate_date}`} collapsible defaultOpen={false} />
      ))}

      {(page > 0 || hist.hasMore) && (
        <div className="pager">
          {page > 0 ? (
            <Link className="btn small" href={url({ page: page - 1 ? String(page - 1) : undefined })}>
              ‹ Newer
            </Link>
          ) : (
            <span />
          )}
          {hist.hasMore && (
            <Link className="btn small" href={url({ page: String(page + 1) })}>
              Older ›
            </Link>
          )}
        </div>
      )}
    </div>
  );
}
