import { requireAccess } from '@/lib/auth';
import { getRecentOfficial, getRecord, getUserTickets } from '@/lib/db';
import { TIERS } from '@/lib/engine/tiers';
import { STAT_LABELS, type Tier } from '@/lib/engine/types';
import { notStarted, ticketFromRow } from '@/lib/view';
import { RecordLineCard as Line } from '@/components/RecordLine';
import Link from 'next/link';
import { TicketCard } from '@/components/TicketCard';
import { signOut } from '../actions';

export const dynamic = 'force-dynamic';

export default async function RecordPage() {
  const v = await requireAccess();
  const [rec, recent, mine] = await Promise.all([getRecord(v.userId), getRecentOfficial(12), getUserTickets(v.userId, 15)]);

  return (
    <div className="stack">
      <div className="section-head">
        <h2>Official picks</h2>
        <p className="muted">
          Public: everyone sees this record (<Link href="/results">results page</Link>). Graded automatically after games end. 1 unit per ticket.
        </p>
      </div>
      <div className="rec-grid">
        {rec.byTier.map((r) => (
          <Line key={r.key} r={r} label={TIERS[r.key as Tier].label} href={`/results?tier=${r.key}#history`} />
        ))}
      </div>
      <Line r={rec.officialTotal} label="All official" href="/results#history" />

      <div className="section-head">
        <h2>Your plays</h2>
        <p className="muted">Everything you built or the AI built for you. Private: only you see these unless you post one.</p>
      </div>
      {rec.tailoredMine && <Line r={rec.tailoredMine} label="Your record" />}

      {rec.legStats.length > 0 && (
        <details className="card" open>
          <summary>Leg hit rate by line type (official)</summary>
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
            <TicketCard key={t.id} t={ticketFromRow(t)} title={`${TIERS[t.tier].label} #${t.ticket_no} · ${t.sport.toUpperCase()} · ${t.slate_date}`} collapsible defaultOpen={false} />
          ))}
        </>
      )}

      <form action={signOut}>
        <button className="btn">Sign out</button>
      </form>
    </div>
  );
}
