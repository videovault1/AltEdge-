'use client';
import { useState } from 'react';
import { TIERS, isSameGame } from '@/lib/engine/tiers';
import { fmtOdds, fmtPct, notStarted, type LegView, type TicketView } from '@/lib/view';
import { formatGameTime } from '@/lib/time';

export function TicketCard({ t, title }: { t: TicketView; title?: string }) {
  const tier = TIERS[t.tier];
  const pct = t.modelProb < 0.1 ? fmtPct(t.modelProb, 1) : fmtPct(t.modelProb);
  const modelLegs = t.legs.some((l) => l.pricing === 'model');
  const sgp = isSameGame(t.legs);
  return (
    <article className={`ticket tier-${t.tier} status-${t.status ?? 'pending'}`}>
      <header className="ticket-head">
        <div>
          <div className="ticket-tier">{title ?? `${tier.label} · Ticket ${t.ticketNo}`}</div>
          <div className="ticket-sub">
            {t.legs.length} leg{t.legs.length === 1 ? '' : 's'}
            {sgp ? ' · same-game parlay' : ''} · model {pct} to hit
          </div>
        </div>
        <div className="ticket-odds">
          <span>{fmtOdds(t.americanOdds)}</span>
          <small>$10 pays ${(t.decimalOdds * 10).toFixed(2)}</small>
        </div>
      </header>
      {t.status && t.status !== 'pending' && <div className={`status status-${t.status}`}>{t.status.toUpperCase()}</div>}
      {t.summary && <p className="summary">{t.summary}</p>}
      {sgp && (
        <p className="summary small muted">
          Same-game parlay: books price linked legs together, so your book&apos;s SGP payout will usually be lower than the odds shown. Build it in your book&apos;s SGP tab to see the real price.
        </p>
      )}
      {modelLegs && <p className="summary small muted">Model-line legs show the minimum price worth taking. Check your book: take it at that price or better.</p>}
      <ul className="legs">
        {t.legs.map((l, i) => (
          <Leg key={`${l.selection}-${i}`} l={l} />
        ))}
      </ul>
      {t.tracked && <div className="tracked">Tracked on your Record{t.canPost ? ' · only you can see it unless you post it' : ''}</div>}
      {t.id && t.canPost && !t.posted && notStarted(t) && <PostToFeed ticketId={t.id} />}
    </article>
  );
}

function PostToFeed({ ticketId }: { ticketId: string }) {
  const [open, setOpen] = useState(false);
  const [caption, setCaption] = useState('');
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle');
  const [err, setErr] = useState<string | null>(null);
  async function post() {
    setState('busy');
    const res = await fetch('/api/social/posts', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ticketId, caption }),
    });
    const d = await res.json();
    if (res.ok) setState('done');
    else {
      setErr(d.error);
      setState('idle');
    }
  }
  if (state === 'done') return <div className="tracked">Posted to your profile and the feed. It turns green or red when the games end.</div>;
  return (
    <div className="post-to-feed">
      {open ? (
        <>
          <input value={caption} maxLength={500} onChange={(e) => setCaption(e.target.value)} placeholder="Say something about it (optional)" />
          <button type="button" className="btn small primary" disabled={state === 'busy'} onClick={post}>
            Post
          </button>
        </>
      ) : (
        <button type="button" className="btn small" onClick={() => setOpen(true)}>
          Post to feed
        </button>
      )}
      {err && <p className="notice">{err}</p>}
    </div>
  );
}

export interface LegAction {
  on: boolean;
  onClick: () => void;
}

export function Leg({ l, action }: { l: LegView; action?: LegAction }) {
  const [open, setOpen] = useState(false);
  const done = l.result && l.result !== 'pending';
  return (
    <li className={`leg result-${l.result ?? 'pending'} ${action ? 'addable' : ''}`}>
      {action && (
        <button type="button" className={`add ${action.on ? 'on' : ''}`} onClick={action.onClick} aria-label={action.on ? 'Remove from slip' : 'Add to slip'}>
          {action.on ? '✓' : '+'}
        </button>
      )}
      <button type="button" className="leg-main" onClick={() => setOpen(!open)} aria-expanded={open}>
        <div className="leg-left">
          <div className="leg-sel">{l.selection}</div>
          <div className="leg-meta">
            {l.matchup} · {formatGameTime(l.commenceTime)} · <span className={l.lineType === 'alt' ? 'alt' : 'main'}>{l.lineType === 'alt' ? 'ALT' : 'MAIN'}</span>
          </div>
          <div className="chips">
            <span className="chip">Model {fmtPct(l.modelProb)}</span>
            <span className={`chip ${l.edge > 0 ? 'pos' : 'neg'}`}>
              Edge {l.edge > 0 ? '+' : ''}
              {(l.edge * 100).toFixed(1)}%
            </span>
            <span className="chip">L10 {l.hitL10}</span>
            {l.h2h && <span className="chip">H2H {l.h2h}</span>}
            {l.streak >= 3 && <span className="chip hot">{l.streak} straight</span>}
            {l.flags.length > 0 && <span className="chip warn">{l.flags.length} change{l.flags.length > 1 ? 's' : ''}</span>}
          </div>
        </div>
        <div className="leg-right">
          <div className="leg-price">{fmtOdds(l.price)}</div>
          <div className="leg-book">{l.pricing === 'model' ? 'Model · or better' : l.book}</div>
          {done && (
            <div className={`res res-${l.result}`}>
              {l.result}
              {l.actual !== null && l.actual !== undefined ? ` · ${l.actual}` : ''}
            </div>
          )}
        </div>
      </button>
      {open && (
        <div className="leg-why">
          <ul>
            {l.reasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
          {l.flags.length > 0 && (
            <ul className="flags">
              {l.flags.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </li>
  );
}
