import Link from 'next/link';
import { getOfficialHistory, getRecord, type ResultFilter } from '@/lib/db';
import { TIERS, TIER_ORDER } from '@/lib/engine/tiers';
import type { SlateSport, Tier } from '@/lib/engine/types';
import { STYLE_LABEL, ticketFromRow } from '@/lib/view';
import { TicketCard } from '@/components/TicketCard';
import { RecordLineCard } from '@/components/RecordLine';
import { APP_NAME } from '@/lib/config';
import { etWeek } from '@/lib/time';

export const dynamic = 'force-dynamic';
export const metadata = { title: `Official record · ${APP_NAME}` };

type Search = { tier?: string; result?: string; sport?: string; page?: string; w?: string };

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

/**
 * Public: the official picks' record, one week (Mon–Sun ET) at a time, and every graded ticket behind it.
 * Past weeks stay one tap back; nothing is deleted. Today's open picks stay members-only.
 */
export default async function ResultsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = await searchParams;
  const tier = TIER_ORDER.includes(sp.tier as Tier) ? (sp.tier as Tier) : undefined;
  const result = RESULTS.some((r) => r.key === sp.result) ? (sp.result as ResultFilter) : undefined;
  const sport = SPORTS.some((x) => x.key === sp.sport) ? (sp.sport as SlateSport) : undefined;
  const page = Math.max(0, Number(sp.page) || 0);
  const week = etWeek(Math.min(52, Math.max(0, Math.floor(Number(sp.w) || 0))));
  const w = week.offset ? String(week.offset) : undefined;

  const [rec, hist] = await Promise.all([getRecord(undefined, week), getOfficialHistory({ tier, result, sport, page, week })]);
  const legs = rec.officialLegs.legsWon + rec.officialLegs.legsLost;

  const url = (next: Partial<Record<keyof Search, string | undefined>>) => {
    const p = new URLSearchParams();
    const merged = { w, tier, result, sport, ...next };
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
        <h1>{week.offset === 0 ? 'This week' : week.offset === 1 ? 'Last week' : 'Week'}</h1>
        <p className="muted">
          {week.label} · Official tickets, graded automatically after the games. Records start fresh every Monday; past weeks stay one tap back. 1 unit per
          ticket. Tap a tier to see its picks.
        </p>
      </div>
      <div className="pager">
        <Link className="btn small" href={url({ w: String(week.offset + 1), page: undefined })}>
          ‹ Previous week
        </Link>
        {week.offset > 0 ? (
          <Link className="btn small" href={url({ w: week.offset - 1 ? String(week.offset - 1) : '', page: undefined })}>
            {week.offset === 1 ? 'This week ›' : 'Next week ›'}
          </Link>
        ) : (
          <span />
        )}
      </div>
      {legs > 0 && (
        <p className="rec-summary">
          Legs hit this {week.offset === 0 ? 'week' : 'week shown'}: <strong>{rec.officialLegs.legsWon}</strong> of {legs} (
          {Math.round((rec.officialLegs.legsWon / legs) * 100)}%)
        </p>
      )}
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
      <p className="muted small">
        Risky and Very Risky tickets are long parlays built for big payouts: most of them lose, and one win covers many losses. Model-line legs are graded
        at their posted target price. <Link href="/login">Get today&apos;s picks</Link>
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
        <p className="muted">{page > 0 ? 'No more graded tickets this week.' : 'No graded tickets here yet this week. Tickets show up once their games finish.'}</p>
      )}
      {hist.rows.map((t) => (
        <TicketCard key={t.id} t={ticketFromRow(t)} title={`${TIERS[t.tier].label} ${t.style ? `· ${STYLE_LABEL[t.style]}` : `#${t.ticket_no}`} · ${t.sport.toUpperCase()} · ${t.slate_date}`} collapsible defaultOpen={false} />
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
