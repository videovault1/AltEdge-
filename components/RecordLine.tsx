import Link from 'next/link';
import type { RecordLine } from '@/lib/db';

/**
 * One record line (a tier, or the member's own builds) for one week.
 * Besides tickets won and lost it shows how many legs hit, and for long tickets how many
 * wins it takes to break even, so a week of losing 10-leg tickets reads in context.
 */
export function RecordLineCard({ r, label, href, active }: { r: RecordLine; label: string; href?: string; active?: boolean }) {
  const settled = r.won + r.lost;
  const legs = (r.legsWon ?? 0) + (r.legsLost ?? 0);
  const breakEven = r.avgDecimal && r.avgDecimal >= 3 ? Math.round(r.avgDecimal) : undefined;
  const body = (
    <>
      <div className="rec-label">
        {label}
        {href && <span className="rec-go">See picks ›</span>}
      </div>
      <div className="rec-wl">
        {r.won}-{r.lost}
        {r.push ? `-${r.push}` : ''}
      </div>
      <div className="rec-sub">
        {settled ? `${Math.round((r.won / settled) * 100)}% of tickets` : 'no results yet'}
        {r.pending ? ` · ${r.pending} pending` : ''}
      </div>
      {legs > 0 && (
        <div className="rec-sub">
          Legs {r.legsWon}/{legs} hit ({Math.round(((r.legsWon ?? 0) / legs) * 100)}%)
        </div>
      )}
      {breakEven && <div className="rec-sub">Pays ~{breakEven}x: 1 win in {breakEven} breaks even</div>}
      {settled > 0 && (
        <div className={`rec-units ${r.units >= 0 ? 'pos' : ''}`}>
          {r.units >= 0 ? '+' : ''}
          {r.units.toFixed(2)}u · ROI {(r.roi * 100).toFixed(0)}%
        </div>
      )}
    </>
  );
  if (!href) return <div className="rec">{body}</div>;
  return (
    <Link href={href} className={`rec rec-link ${active ? 'on' : ''}`}>
      {body}
    </Link>
  );
}
