import Link from 'next/link';
import { Suspense } from 'react';
import { requireAccess } from '@/lib/auth';
import { getOfficialTickets, getSlateMeta } from '@/lib/db';
import { TIERS, TIER_ORDER } from '@/lib/engine/tiers';
import { parseSport, SLATE_SPORTS, SPORT_LABEL, type Tier } from '@/lib/engine/types';
import { ticketFromRow, type TicketView } from '@/lib/view';
import { etDate, formatDay } from '@/lib/time';
import { BookPicker } from '@/components/BookPicker';
import { StreakLadder } from '@/components/StreakLadder';
import { TierTabs } from '@/components/TierTabs';
import { WhatsNew } from '@/components/WhatsNew';
import { unseenUpdates } from '@/lib/changelog';
import { bookByKey } from '@/lib/books';
import { HomeLadders, LaddersSkeleton, LongshotSlot } from './sections';

export const dynamic = 'force-dynamic';

export default async function PicksPage({ searchParams }: { searchParams: Promise<{ sport?: string; tier?: string }> }) {
  const viewer = await requireAccess();
  const book = bookByKey(viewer.profile.sportsbook);
  const sp = await searchParams;
  const sport = parseSport(sp.sport);
  const tier: Tier = (TIER_ORDER as string[]).includes(sp.tier ?? '') ? (sp.tier as Tier) : 'safe';

  // The slate's details and today's tickets at the same time; only if the latest slate isn't today's (before the
  // noon run) is a second fetch needed.
  const today = etDate();
  const [meta, todays] = await Promise.all([getSlateMeta(sport), getOfficialTickets(sport, today)]);
  const rows = !meta ? [] : meta.slateDate === today ? todays : await getOfficialTickets(sport, meta.slateDate);
  const byTier: Record<string, TicketView[]> = {};
  for (const t of TIER_ORDER) byTier[t] = rows.filter((r) => r.tier === t).map(ticketFromRow);
  const tiers = TIER_ORDER.map((t) => ({
    key: t,
    label: TIERS[t].label,
    legsLabel: TIERS[t].legsLabel,
    blurb: TIERS[t].blurb,
    empty: meta
      ? `No ${TIERS[t].label} tickets cleared the bar today. The engine only issues tickets where every leg shows an edge.`
      : sport === 'mix'
        ? 'Mixed-sport picks post around 12:20 PM ET, after the NBA, NFL and NHL runs.'
        : `Today's ${SPORT_LABEL[sport]} picks haven't been generated yet. They post around noon ET on game days.`,
  }));

  return (
    <div className="stack">
      <WhatsNew updates={unseenUpdates(viewer.profile.seen_update, viewer.profile.created_at)} />
      <div className="home-actions">
        <BookPicker value={book?.key ?? null} compact />
        <Suspense fallback={null}>
          <LongshotSlot book={book} />
        </Suspense>
      </div>
      <StreakLadder initialSport={sport} />
      <Suspense fallback={<LaddersSkeleton />}>
        <HomeLadders userId={viewer.userId} book={book} />
      </Suspense>
      <TierTabs
        tiers={tiers}
        tickets={byTier}
        initial={tier}
        sport={sport}
        sports={SLATE_SPORTS.map((s) => ({ key: s, label: SPORT_LABEL[s] }))}
        dayLine={meta ? `${formatDay(meta.slateDate)} · ${meta.events} game${meta.events === 1 ? '' : 's'}` : 'Picks post around noon ET'}
        prefix={sport === 'mix' ? 'Legs from NBA, NFL and NHL games together. ' : ''}
        book={book}
      />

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
        Tap any leg for the numbers behind it. Want something different? <Link href="/build">Build your own</Link>, or tap Ask AI below.
      </p>
    </div>
  );
}
