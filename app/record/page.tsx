import { requireAccess } from '@/lib/auth';
import { getRecentOfficial, getRecord, getUserTickets } from '@/lib/db';
import { TIERS } from '@/lib/engine/tiers';
import { STAT_LABELS, type Tier } from '@/lib/engine/types';
import { notStarted, STYLE_LABEL, ticketFromRow } from '@/lib/view';
import { RecordLineCard as Line } from '@/components/RecordLine';
import Link from 'next/link';
import { TicketCard } from '@/components/TicketCard';
import { signOut } from '../actions';
import { etWeek } from '@/lib/time';
import { getMemberStats } from '@/lib/stats';
import { MyStats } from '@/components/MyStats';

export const dynamic = 'force-dynamic';

export default async function RecordPage() {
  const v = await requireAccess();
  const week = etWeek(0);
  const [rec, recent, mine, stats] = await Promise.all([
    getRecord(v.userId, week),
    getRecentOfficial(12),
    getUserTickets(v.userId, 15),
    getMemberStats(v.userId).catch(() => null),
  ]);
  const legs = rec.officialLegs.legsWon + rec.officialLegs.legsLost;

  return (
    <div className="stack">
      {stats && <MyStats s={stats} />}
      <div className="section-head">
        <h2>Official picks this week</h2>
        <p className="muted">
          {week.label}. Starts fresh every Monday; past weeks are on the <Link href="/results">results page</Link>. Graded automatically after games end. 1
          unit per ticket.
        </p>
      </div>
      {legs > 0 && (
        <p className="rec-summary">
          Legs hit this week: <strong>{rec.officialLegs.legsWon}</strong> of {legs} ({Math.round((rec.officialLegs.legsWon / legs) * 100)}%)
        </p>
      )}
      <div className="rec-grid">
        {rec.byTier.map((r) => (
          <Line key={r.key} r={r} label={TIERS[r.key as Tier].label} href={`/results?tier=${r.key}#history`} />
        ))}
      </div>

      <div className="section-head">
        <h2>Your plays this week</h2>
        <p className="muted">Builds you tapped Track on (or posted). Private: only you see these unless you post one.</p>
      </div>
      {rec.tailoredMine && <Line r={rec.tailoredMine} label="Your record" />}

      {rec.legStats.length > 0 && (
        <details className="card" open>
          <summary>This week&apos;s official legs by line type</summary>
          <table className="tbl">
            <thead>
              <tr>
                <th>Line</th>
                <th>Type</th>
                <th>W-L</th>
                <th>Hit</th>
              </tr>
            </thead>
            <tbody>
              {rec.legStats.map((s) => (
                <tr key={`${s.statKey}-${s.lineType}`}>
                  <td>{STAT_LABELS[s.statKey] ?? s.statKey}</td>
                  <td>{s.lineType}</td>
                  <td>
                    {s.won}-{s.lost}
                  </td>
                  <td>{Math.round((s.won / (s.won + s.lost)) * 100)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}

      {mine.length > 0 && (
        <>
          <h3>Your recent plays</h3>
          {mine.map((t) => {
            const view = ticketFromRow(t);
            const tv = { ...view, posted: t.posted, canPost: !t.posted && notStarted(view) };
            return <TicketCard key={t.id} t={tv} title={`${TIERS[t.tier].label} · ${t.origin === 'assistant' ? 'AI' : 'Builder'} · ${t.slate_date}${t.posted ? ' · posted' : ''}`} collapsible defaultOpen={false} />;
          })}
        </>
      )}

      {recent.length > 0 && (
        <>
          <h3>Recent official results</h3>
          {recent.map((t) => (
            <TicketCard key={t.id} t={ticketFromRow(t)} title={`${TIERS[t.tier].label} ${t.style ? `· ${STYLE_LABEL[t.style]}` : `#${t.ticket_no}`} · ${t.sport.toUpperCase()} · ${t.slate_date}`} collapsible defaultOpen={false} />
          ))}
        </>
      )}

      <form action={signOut}>
        <button className="btn">Sign out</button>
      </form>
    </div>
  );
}
