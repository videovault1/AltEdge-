'use client';
import { useState } from 'react';
import { TIERS, isSameGame } from '@/lib/engine/tiers';
import { fmtOdds, fmtPct, notStarted, STYLE_LABEL, ticketAtBook, type LegView, type TicketView } from '@/lib/view';
import { bookLink, type Sportsbook } from '@/lib/books';
import { formatGameTime } from '@/lib/time';
import { liveFor, useLiveGames, type LiveLeg } from './live';

function Chevron({ up }: { up?: boolean }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={up ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'} />
    </svg>
  );
}

/**
 * One ticket: title row, an odds / hit chance / payout strip, then the legs as a compact table.
 * `collapsible` tickets show only the title row until tapped (used for second tickets and history lists).
 */
export function TicketCard({
  t: posted,
  title,
  collapsible = false,
  defaultOpen = true,
  book,
}: {
  t: TicketView;
  title?: string;
  collapsible?: boolean;
  defaultOpen?: boolean;
  /** The member's app: show the ticket with its lines and prices. */
  book?: Sportsbook | null;
}) {
  const atBook = ticketAtBook(posted, book);
  const t = atBook.ticket;
  const [open, setOpen] = useState(!collapsible || defaultOpen);
  // Builds start as drafts; the member taps Track (or posts it) to put it on their record.
  const [tracked, setTracked] = useState(!!t.tracked);
  const tier = TIERS[t.tier];
  const pct = t.modelProb < 0.1 ? fmtPct(t.modelProb, 1) : fmtPct(t.modelProb);
  const settled = t.status && t.status !== 'pending' ? t.status : null;
  const modelLegs = t.legs.some((l) => l.pricing === 'model');
  const sgp = isSameGame(t.legs);
  const name = title ?? `${tier.label} · ${t.style ? STYLE_LABEL[t.style] : `Ticket ${t.ticketNo}`}`;
  // Live progress while games are on: refreshed every 30s, shared across every ticket on screen.
  const liveGames = useLiveGames(t.legs);
  const lives = t.legs.map((l) => liveFor(l, liveGames));
  const tracking = lives.filter((x): x is LiveLeg => !!x);
  const onNow = tracking.some((x) => x.game.state === 'in');
  const hits = tracking.filter((x) => x.state === 'hit').length + t.legs.filter((l) => l.result === 'won').length;
  const misses = tracking.filter((x) => x.state === 'miss').length;

  const titleRow = (
    <>
      <span className="t-title">
        <span className={`t-dot tier-${t.tier}`} aria-hidden />
        <span className="t-name">{name}</span>
        <span className="muted">
          {' '}
          · {t.legs.length} leg{t.legs.length === 1 ? '' : 's'}
          {sgp ? ' · same game' : ''}
        </span>
      </span>
      <span className="t-right">
        {!settled && tracking.length > 0 && (
          <span className={`badge ${misses ? 'badge-lost' : 'badge-live'}`}>
            {onNow && <span className="live-dot" aria-hidden />}
            {misses ? `${misses} MISSED` : `${hits}/${t.legs.length} HIT`}
          </span>
        )}
        {settled && <span className={`badge badge-${settled}`}>{settled.toUpperCase()}</span>}
        {collapsible && !open && <span className="t-odds">{fmtOdds(t.americanOdds)}</span>}
        {collapsible && <Chevron up={open} />}
      </span>
    </>
  );

  return (
    <article className={`ticket tier-${t.tier} status-${t.status ?? 'pending'}`}>
      {collapsible ? (
        <button type="button" className="t-head" onClick={() => setOpen(!open)} aria-expanded={open}>
          {titleRow}
        </button>
      ) : (
        <div className="t-head">{titleRow}</div>
      )}
      {open && (
        <>
          <div className="t-stats">
            <div>
              <span>Odds</span>
              <strong>{fmtOdds(t.americanOdds)}</strong>
            </div>
            <div>
              <span>{settled ? 'Model had' : 'Hit chance'}</span>
              <strong className="pos">{pct}</strong>
            </div>
            <div>
              <span>$10 pays</span>
              <strong>${(t.decimalOdds * 10).toFixed(2)}</strong>
            </div>
          </div>
          {t.summary && <p className="t-note">{t.summary}</p>}
          {book && atBook.priced && (
            <p className="t-note muted">
              Odds on {book.name}
              {atBook.swapped ? ` · ${atBook.swapped} leg${atBook.swapped === 1 ? ' uses its' : 's use its'} closest line` : ''}
            </p>
          )}
          {book && (!t.status || t.status === 'pending') && (
            <a className="btn small open-app" href={bookLink(book, [...new Set(t.legs.map((l) => l.track?.sport))].length === 1 ? t.legs[0]?.track?.sport : undefined)} target="_blank" rel="noopener noreferrer">
              Open in {book.name} ›
            </a>
          )}
          {book && atBook.missing > 0 && (
            <p className="t-note warn-note">
              {atBook.missing} leg{atBook.missing === 1 ? " isn't" : "s aren't"} on {book.name} today. Odds shown are the best price at other apps.
            </p>
          )}
          {sgp && (
            <p className="t-note muted">Same-game parlay: your book&apos;s SGP payout will usually be lower than shown. Build it in its SGP tab to see the real price.</p>
          )}
          {modelLegs && <p className="t-note muted">Model-line legs show the lowest price worth taking. Take them on your book at that price or better.</p>}
          <LegHead />
          <ul className="legs">
            {t.legs.map((l, i) => (
              <Leg key={`${l.selection}-${i}`} l={l} live={lives[i]} />
            ))}
          </ul>
          {tracked ? (
            <div className="tracked">Tracked on your Record{t.canPost ? ' · only you see it unless you post it' : ''}</div>
          ) : t.id && t.canTrack ? (
            notStarted(t) ? (
              <TrackBet ticketId={t.id} onTracked={() => setTracked(true)} />
            ) : (
              <div className="muted small">Not tracked: a game on this ticket has started.</div>
            )
          ) : null}
          {t.id && t.canPost && !t.posted && notStarted(t) && <PostToFeed ticketId={t.id} tracked={tracked} onPosted={() => setTracked(true)} />}
        </>
      )}
    </article>
  );
}

/** Column labels for a list of legs. */
export function LegHead({ addable }: { addable?: boolean }) {
  return (
    <div className={`leg-cols ${addable ? 'addable' : ''}`} aria-hidden>
      {addable && <span />}
      <span>Leg</span>
      <span>Model</span>
      <span>Streak</span>
      <span>Odds</span>
    </div>
  );
}

/** Adds a built ticket to the member's own record. Nothing is tracked until they tap this. */
function TrackBet({ ticketId, onTracked }: { ticketId: string; onTracked: () => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function track() {
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch('/api/track', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ticketId }) });
      const d = await res.json().catch(() => ({}));
      if (res.ok) onTracked();
      else setErr(d.error ?? 'Could not track it.');
    } catch {
      setErr('Network error');
    }
    setBusy(false);
  }
  return (
    <div className="track-bet">
      <button type="button" className="btn primary" disabled={busy} onClick={track}>
        {busy ? 'Tracking…' : 'Track this bet'}
      </button>
      <span className="muted small">Not on your Record until you tap Track.</span>
      {err && <p className="notice">{err}</p>}
    </div>
  );
}

function PostToFeed({ ticketId, tracked, onPosted }: { ticketId: string; tracked: boolean; onPosted: () => void }) {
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
    if (res.ok) {
      setState('done');
      onPosted();
    } else {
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
          {!tracked && <span className="muted small">Posting also tracks it on your Record.</span>}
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

/** One leg as a table row: pick and game on the left, model %, streak and odds in columns. Tap for the reasons. */
export function Leg({ l, action, live }: { l: LegView; action?: LegAction; live?: LiveLeg | null }) {
  const [open, setOpen] = useState(false);
  const done = l.result && l.result !== 'pending';
  const where = l.pricing === 'model' ? 'Model line' : l.book;
  return (
    <li className={`leg result-${l.result ?? 'pending'} ${action ? 'addable' : ''}`}>
      {action && (
        <button type="button" className={`add ${action.on ? 'on' : ''}`} onClick={action.onClick} aria-label={action.on ? 'Remove from slip' : 'Add to slip'}>
          {action.on ? '✓' : '+'}
        </button>
      )}
      <button type="button" className="leg-main" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="leg-left">
          <span className="leg-sel">{l.selection}</span>
          <span className="leg-meta">
            {l.matchup} · {formatGameTime(l.commenceTime)} · {where} · <span className={l.lineType === 'alt' ? 'alt' : 'main'}>{l.lineType === 'alt' ? 'ALT' : 'MAIN'}</span>
          </span>
          {l.swappedFrom && <span className="leg-swap">{l.book}&apos;s closest line · pick was {l.swappedFrom}</span>}
          {l.missingAt && <span className="leg-swap warn">Not on {l.missingAt} today</span>}
          {live && (
            <span className={`live live-${live.state}`}>
              <span className="live-bar" aria-hidden>
                <span style={{ width: `${Math.round(live.fill * 100)}%` }} />
              </span>
              <span className="live-text">
                <strong>{live.value}</strong> · {live.label}
                {live.game.detail ? ` · ${live.game.detail}` : ''}
              </span>
            </span>
          )}
          {done && (
            <span className={`res res-${l.result}`}>
              {l.result}
              {l.actual !== null && l.actual !== undefined ? ` · finished ${l.actual}` : ''}
            </span>
          )}
        </span>
        <span className="leg-num pos">{fmtPct(l.modelProb)}</span>
        <span className="leg-num hot">{l.streak > 0 ? l.streak : '–'}</span>
        <span className="leg-num">{fmtOdds(l.price)}</span>
      </button>
      {open && (
        <div className="leg-why">
          <div className="chips">
            <span className={`chip ${l.edge > 0 ? 'pos' : 'neg'}`}>
              Edge {l.edge > 0 ? '+' : ''}
              {(l.edge * 100).toFixed(1)}%
            </span>
            <span className="chip">Book implies {fmtPct(l.impliedProb)}</span>
            <span className="chip">L10 {l.hitL10}</span>
            {l.h2h && <span className="chip">vs opp {l.h2h}</span>}
            {l.pricing === 'model' && <span className="chip warn">Take at {fmtOdds(l.price)} or better</span>}
          </div>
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
