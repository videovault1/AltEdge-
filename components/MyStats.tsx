import type { MemberStats, Split } from '@/lib/stats';

const pct = (s: { hits: number; total: number }) => (s.total ? `${Math.round((s.hits / s.total) * 100)}%` : '–');

function Bars({ title, rows }: { title: string; rows: Split[] }) {
  if (!rows.length) return null;
  return (
    <div className="stack tight">
      <span className="lbl">{title}</span>
      {rows.map((r) => (
        <div key={r.label} className="ms-bar">
          <span className="ms-name">{r.label}</span>
          <span className="ms-track" aria-hidden>
            <i style={{ width: `${r.total ? (r.hits / r.total) * 100 : 0}%` }} />
          </span>
          <span className="ms-val">
            {pct(r)} <small>{r.hits}/{r.total}</small>
          </span>
        </div>
      ))}
    </div>
  );
}

/** Your stats, all time: from the bets you track and your own Challenge picks. */
export function MyStats({ s }: { s: MemberStats }) {
  const settled = s.tickets.won + s.tickets.lost;
  if (!settled && !s.legs.total) {
    return (
      <section className="card stack tight">
        <strong>Your stats</strong>
        <p className="muted small">Track a bet from Build or the AI (tap Track this bet) and your hit rates by sport and bet type build up here.</p>
      </section>
    );
  }
  return (
    <section className="card stack" aria-label="Your stats">
      <div className="row between">
        <strong>Your stats</strong>
        <span className="muted small">All time · tracked bets</span>
      </div>
      <div className="ms-grid">
        <div>
          <span>Record</span>
          <strong>
            {s.tickets.won}–{s.tickets.lost}
          </strong>
        </div>
        <div>
          <span>Legs hit</span>
          <strong>{pct(s.legs)}</strong>
        </div>
        <div>
          <span>Units</span>
          <strong className={s.units >= 0 ? 'pos' : ''}>
            {s.units >= 0 ? '+' : ''}
            {s.units}
          </strong>
        </div>
        <div>
          <span>Best streak</span>
          <strong>{s.streak.best}</strong>
        </div>
      </div>
      <span className="muted small">
        Last 30 days: {s.last30.won}–{s.last30.lost}
        {s.streak.current > 1 ? ` · ${s.streak.current} wins in a row right now` : ''}
        {s.bestHit ? ` · biggest hit ${s.bestHit.odds > 0 ? '+' : ''}${s.bestHit.odds} (${s.bestHit.legs} legs)` : ''}
        {s.tickets.pending ? ` · ${s.tickets.pending} still open` : ''}
      </span>
      <Bars title="By sport (legs)" rows={s.bySport} />
      <Bars title="By bet type (legs)" rows={s.byType} />
    </section>
  );
}
