import Link from 'next/link';
import { requireAccess } from '@/lib/auth';
import { getOfficialTickets, getSlateMeta } from '@/lib/db';
import { TIERS, TIER_ORDER } from '@/lib/engine/tiers';
import { parseSport, SLATE_SPORTS, SPORT_LABEL, type Tier } from '@/lib/engine/types';
import { STYLE_LABEL, ticketFromRow } from '@/lib/view';
import { formatDay } from '@/lib/time';
import { TicketCard } from '@/components/TicketCard';
import { ChallengeCard } from '@/components/ChallengeCard';
import { BookPicker } from '@/components/BookPicker';
import { StreakLadder } from '@/components/StreakLadder';
import { LongshotPopup } from '@/components/LongshotPopup';
import { getTodaysLongshot } from '@/lib/pipeline/longshot';
import { WhatsNew } from '@/components/WhatsNew';
import { unseenUpdates } from '@/lib/changelog';
import { getChallengeState, getMyChallenge } from '@/lib/challenge';
import { bookByKey } from '@/lib/books';

export const dynamic = 'force-dynamic';

export default async function PicksPage({ searchParams }: { searchParams: Promise<{ sport?: string; tier?: string }> }) {
  const viewer = await requireAccess();
  const book = bookByKey(viewer.profile.sportsbook);
  const sp = await searchParams;
  const sport = parseSport(sp.sport);
  const tier: Tier = (TIER_ORDER as string[]).includes(sp.tier ?? '') ? (sp.tier as Tier) : 'safe';
  const [meta, challenge, mine, nbaLadder, mineNba, longshot] = await Promise.all([
    getSlateMeta(sport),
    getChallengeState(30).catch(() => null),
    getMyChallenge(viewer.userId).catch(() => null),
    getChallengeState(30, 'nba').catch(() => null),
    getMyChallenge(viewer.userId, 'nba').catch(() => null),
    getTodaysLongshot().catch(() => null),
  ]);
  const rows = meta ? await getOfficialTickets(sport, meta.slateDate) : [];
  const tickets = rows.filter((t) => t.tier === tier).map(ticketFromRow);
  const cfg = TIERS[tier];

  return (
    <div className="stack">
      <WhatsNew updates={unseenUpdates(viewer.profile.seen_update, viewer.profile.created_at)} />
      <div className="home-actions">
        <BookPicker value={book?.key ?? null} compact />
        <LongshotPopup play={longshot} book={book} />
      </div>
      <StreakLadder initialSport={sport} />
      {challenge && <ChallengeCard tally={challenge} today={challenge.today} mine={mine} book={book} />}
      {nbaLadder && <ChallengeCard kind="nba" tally={nbaLadder} today={nbaLadder.today} mine={mineNba} book={book} />}
      <div className="picks-top">
        <span className="muted small">{meta ? `${formatDay(meta.slateDate)} · ${meta.events} game${meta.events === 1 ? '' : 's'}` : 'Picks post around noon ET'}</span>
        <div className="seg mini">
          {SLATE_SPORTS.map((s) => (
            <Link key={s} href={`/picks?sport=${s}&tier=${tier}`} className={s === sport ? 'on' : ''}>
              {SPORT_LABEL[s]}
            </Link>
          ))}
        </div>
      </div>

      <nav className="tier-tabs bleed" aria-label="Risk tier">
        {TIER_ORDER.map((t) => (
          <Link key={t} href={`/picks?sport=${sport}&tier=${t}`} className={`tier-${t} ${t === tier ? 'on' : ''}`} aria-current={t === tier ? 'page' : undefined}>
            {TIERS[t].label}
            <small>{TIERS[t].legsLabel}</small>
          </Link>
        ))}
      </nav>

      <p className="muted small">
        {sport === 'mix' ? 'Legs from NBA, NFL and NHL games together. ' : ''}
        {cfg.blurb}
      </p>

      {tickets.length ? (
        tickets.map((t, i) => (
          <TicketCard key={t.id} t={t} title={t.style ? STYLE_LABEL[t.style] : `Ticket ${t.ticketNo}`} collapsible defaultOpen={i === 0} book={book} />
        ))
      ) : (
        <div className="empty">
          {meta
            ? `No ${cfg.label} tickets cleared the bar today. The engine only issues tickets where every leg shows an edge.`
            : sport === 'mix'
              ? 'Mixed-sport picks post around 12:20 PM ET, after the NBA, NFL and NHL runs.'
              : `Today's ${SPORT_LABEL[sport]} picks haven't been generated yet. They post around noon ET on game days.`}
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
        Tap any leg for the numbers behind it. Want something different? <Link href="/build">Build your own</Link>, or tap Ask AI below.
      </p>
    </div>
  );
}
