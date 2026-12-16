'use client';
import { useEffect, useState } from 'react';

type Channel = 'text' | 'messenger' | 'email' | 'link';
const VIA: Record<Channel, string> = { text: 'text', messenger: 'Messenger', email: 'email', link: 'link' };

export interface ReferralView {
  code: string;
  links: Record<Channel, string>;
  opens: Record<Channel, number>;
  clicks: number;
  payoutCents: number;
  started: number;
  paid: number;
  owedCents: number;
  paidOutCents: number;
  rows: { channel: Channel | null; handle: string; joined: string; status: 'started' | 'paid' | 'void'; amountCents: number; paidAt: string | null; paidOutAt: string | null }[];
}

const dollars = (c: number) => `$${(c / 100).toLocaleString('en-US', { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
const day = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/New_York' });

/** The member's referral link (only accounts with one see this), share buttons, and what they're owed. */
export function ReferralCard({ r }: { r: ReferralView }) {
  const [origin, setOrigin] = useState('https://www.altedgepicks.com');
  const [copied, setCopied] = useState(false);
  const [canShare, setCanShare] = useState(false);
  useEffect(() => {
    setOrigin(window.location.origin);
    setCanShare(typeof navigator !== 'undefined' && typeof navigator.share === 'function');
  }, []);
  // One link per way of sending, issued from this account: a sign-up only counts if it came through one of them.
  const linkFor = (c: Channel) => `${origin}/r/${r.links[c]}`;
  const link = linkFor('link');
  const pitch = (c: Channel) =>
    `Join me on AltEdge for daily NBA, NFL and NHL picks, a streak board and an AI assistant. 48-hour free trial: ${linkFor(c)}`;
  const enc = encodeURIComponent;

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {}
  }
  async function share() {
    try {
      await navigator.share({ title: 'AltEdge', text: pitch('link'), url: link });
    } catch {}
  }

  return (
    <section className="card stack tight referral" aria-label="Your referral link">
      <div className="row between wrap">
        <strong>Your referral link</strong>
        <span className="muted small">
          {dollars(r.payoutCents)} for every member who pays
        </span>
      </div>
      <div className="ref-link">
        <code>{link.replace(/^https?:\/\//, '')}</code>
        <button type="button" className="btn small" onClick={copy}>
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <div className="ref-share">
        <a className="btn small" href={`sms:?&body=${enc(pitch('text'))}`}>
          Text
        </a>
        <a className="btn small" href={`fb-messenger://share/?link=${enc(linkFor('messenger'))}`}>
          Messenger
        </a>
        <a className="btn small" href={`mailto:?subject=${enc('Join me on AltEdge')}&body=${enc(pitch('email'))}`}>
          Email
        </a>
        {canShare && (
          <button type="button" className="btn small" onClick={share}>
            More…
          </button>
        )}
      </div>

      <div className="ref-stats">
        <div>
          <span className="muted small">Owed to you</span>
          <strong className="ref-owed">{dollars(r.owedCents)}</strong>
        </div>
        <div>
          <span className="muted small">Paid</span>
          <strong>{r.paid}</strong>
        </div>
        <div>
          <span className="muted small">Started</span>
          <strong>{r.started}</strong>
        </div>
        <div>
          <span className="muted small">Link opens</span>
          <strong>{r.clicks}</strong>
        </div>
      </div>
      <span className="muted small">
        Opens by way sent: text {r.opens.text} · Messenger {r.opens.messenger} · email {r.opens.email} · link {r.opens.link}
        {r.paidOutCents > 0 ? ` · paid out so far ${dollars(r.paidOutCents)}` : ''}
      </span>

      {r.rows.length ? (
        <div className="ref-list">
          {r.rows.map((x, i) => (
            <div key={`${x.handle}-${i}`} className="ref-row">
              <span className="grow">
                @{x.handle}{' '}
                <span className="muted small">
                  · joined {day(x.joined)}
                  {x.channel ? ` · via your ${VIA[x.channel]} link` : ''}
                </span>
              </span>
              <span className={`ref-status ${x.status}`}>
                {x.status === 'paid' ? (x.paidOutAt ? `Paid · ${dollars(x.amountCents)} paid out` : `Paid · ${dollars(x.amountCents)} owed`) : x.status === 'void' ? 'Not counted' : 'Started'}
              </span>
            </div>
          ))}
        </div>
      ) : (
        <p className="muted small">
          No sign-ups yet. Only people who sign up from a link sent from here count: they show as Started, then Paid once they subscribe.
        </p>
      )}
    </section>
  );
}
