import Link from 'next/link';
import type { RecordLine } from '@/lib/db';

export function RecordLineCard({ r, label, href, active }: { r: RecordLine; label: string; href?: string; active?: boolean }) {
  const settled = r.won + r.lost;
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
        {settled ? `${Math.round((r.won / settled) * 100)}% hit` : 'no results yet'}
        {r.pending ? ` · ${r.pending} pending` : ''}
      </div>
      <div className={`rec-units ${r.units >= 0 ? 'pos' : 'neg'}`}>
        {r.units >= 0 ? '+' : ''}
        {r.units.toFixed(2)}u · ROI {(r.roi * 100).toFixed(0)}%
      </div>
    </>
  );
  if (!href) return <div className="rec">{body}</div>;
  return (
    <Link href={href} className={`rec rec-link ${active ? 'on' : ''}`}>
      {body}
    </Link>
  );
}
