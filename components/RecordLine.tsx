import type { RecordLine } from '@/lib/db';

export function RecordLineCard({ r, label }: { r: RecordLine; label: string }) {
  const settled = r.won + r.lost;
  return (
    <div className="rec">
      <div className="rec-label">{label}</div>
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
    </div>
  );
}
