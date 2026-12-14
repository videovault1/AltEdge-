'use client';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { TIERS, TIER_ORDER } from '@/lib/engine/tiers';
import type { Tier } from '@/lib/engine/types';
import type { TicketView } from '@/lib/view';
import { TicketCard } from './TicketCard';

interface Msg {
  role: 'user' | 'assistant';
  content: string;
  tickets?: TicketView[];
}

const STORE = 'altedge-ai';
const HIDDEN = ['/subscribe', '/accept', '/login', '/terms'];

/** What the member is looking at, in words the assistant and the header can use. */
function screenOf(path: string, q: URLSearchParams): { label: string; starters: string[] } {
  const general = ['How does this app work?'];
  if (path.startsWith('/picks')) {
    const sport = ({ nfl: 'NFL', nhl: 'NHL', mix: 'Mix (all sports)' } as Record<string, string>)[q.get('sport') ?? ''] ?? 'NBA';
    const tierKey = (TIER_ORDER as string[]).includes(q.get('tier') ?? '') ? (q.get('tier') as Tier) : 'safe';
    const tier = TIERS[tierKey].label;
    return {
      label: `Picks · ${sport} · ${tier}`,
      starters: [`Explain today's ${sport} ${tier} Ticket 1`, 'Swap the weakest leg for something safer', `Build me a riskier ${sport} ticket from tonight's streaks`, ...general],
    };
  }
  if (path.startsWith('/streaks')) {
    return {
      label: 'Streaks (live runs of hits, 3+ to 20+ in a row)',
      starters: ['Longest streaks tonight that are still good value', 'Build me a ticket from 10+ game streaks', 'Any unders on a 15+ game run?', ...general],
    };
  }
  if (path.startsWith('/challenge')) {
    return {
      label: 'Daily Challenge',
      starters: ["Why is today's Challenge pick the safest?", 'How does the Challenge rollover work?', ...general],
    };
  }
  if (path.startsWith('/build')) {
    return {
      label: 'Build (custom tickets, streak board, line ladder)',
      starters: ['Best alt unders tonight, with reasons', 'Build me a 4-leg unders ticket', 'Any blocks or steals streaks worth a look?', 'Find the best rebound streaks tonight', ...general],
    };
  }
  if (path.startsWith('/record') || path.startsWith('/results')) {
    return { label: 'Record', starters: ['How are the official picks doing?', 'Which tier is hitting best so far?', ...general] };
  }
  if (path.startsWith('/feed')) return { label: 'Feed', starters: ['How do I post one of my tickets?', ...general] };
  if (path.startsWith('/u/')) return { label: `Profile @${path.split('/')[2] ?? ''}`, starters: general };
  if (path.startsWith('/settings')) return { label: 'Settings', starters: ['How do I change or cancel my plan?', ...general] };
  return { label: 'AltEdge', starters: ["Explain today's Safe picks", ...general] };
}

/** Tiny markdown: **bold**, bullet lines, paragraphs. */
function render(text: string): ReactNode {
  const bold = (s: string, k: number) =>
    s.split(/(\*\*[^*]+\*\*)/g).map((p, i) => (p.startsWith('**') ? <strong key={`${k}-${i}`}>{p.slice(2, -2)}</strong> : p));
  const out: ReactNode[] = [];
  let list: ReactNode[] = [];
  const flush = () => {
    if (list.length) out.push(<ul key={`u${out.length}`}>{list}</ul>);
    list = [];
  };
  text.split('\n').forEach((line, i) => {
    const m = line.match(/^\s*[-*•]\s+(.*)$/);
    if (m) list.push(<li key={i}>{bold(m[1], i)}</li>);
    else {
      flush();
      if (line.trim()) out.push(<p key={i}>{bold(line.replace(/^#+\s*/, ''), i)}</p>);
    }
  });
  flush();
  return out;
}

const Spark = ({ size = 18, color = 'currentColor' }: { size?: number; color?: string }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z" />
  </svg>
);

/**
 * The assistant as a toggle: an "Ask AI" bar above the tab bar opens a docked panel.
 * The panel covers only the bottom of the screen, so the app keeps scrolling above it.
 * The conversation survives page changes and closing the panel until the member clears it.
 */
export function AiDock() {
  const path = usePathname();
  const params = useSearchParams();
  const [open, setOpen] = useState(false);
  const [tall, setTall] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const screen = screenOf(path, new URLSearchParams(params.toString()));
  const hidden = HIDDEN.some((p) => path.startsWith(p));

  // Restore this tab's conversation; ?ai=1 opens the panel (old /assistant links).
  useEffect(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(STORE) ?? 'null') as { msgs?: Msg[]; open?: boolean; tall?: boolean } | null;
      if (saved?.msgs) setMsgs(saved.msgs);
      if (saved?.open) setOpen(true);
      if (saved?.tall) setTall(true);
    } catch {
      /* storage unavailable: start fresh */
    }
    if (params.get('ai') === '1') setOpen(true);
    setReady(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!ready) return;
    try {
      sessionStorage.setItem(STORE, JSON.stringify({ msgs: msgs.slice(-30), open, tall }));
    } catch {
      /* ignore */
    }
  }, [msgs, open, tall, ready]);

  // Leave room under the page so everything can scroll above the panel.
  useEffect(() => {
    const shown = open && !hidden;
    document.body.classList.toggle('ai-open', shown);
    document.body.classList.toggle('ai-tall', shown && tall);
    return () => document.body.classList.remove('ai-open', 'ai-tall');
  }, [open, tall, hidden]);

  useEffect(() => {
    const el = body.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [msgs, busy, open]);

  if (hidden) return null;

  async function send(text: string) {
    const content = text.trim();
    if (!content || busy) return;
    const next: Msg[] = [...msgs, { role: 'user', content }];
    setMsgs(next);
    setInput('');
    setBusy(true);
    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ messages: next.map(({ role, content }) => ({ role, content })), context: screen.label }),
      });
      const data = await res.json();
      setMsgs([...next, { role: 'assistant', content: data.text ?? data.error ?? 'Something went wrong.', tickets: data.tickets }]);
    } catch {
      setMsgs([...next, { role: 'assistant', content: 'Network error. Try again.' }]);
    }
    setBusy(false);
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    void send(input);
  }

  if (!open) {
    return (
      <button type="button" className="ai-bar" onClick={() => setOpen(true)}>
        <Spark color="#5cf808" />
        <span className="grow">{msgs.length ? 'Continue with AI' : "Ask AI about tonight's picks"}</span>
        <span className="ai-key">AI</span>
      </button>
    );
  }

  return (
    <section className={`aidock ${tall ? 'tall' : ''}`} aria-label="AI assistant">
      <div className="aidock-head">
        <span className="ai-badge">
          <Spark size={16} />
        </span>
        <div className="aidock-title">
          <strong>AltEdge AI</strong>
          <span>Looking at: {screen.label}</span>
        </div>
        {msgs.length > 0 && (
          <button type="button" className="icon-btn" onClick={() => setMsgs([])} disabled={busy} aria-label="Clear conversation">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />
            </svg>
            Clear
          </button>
        )}
        <button type="button" className="icon-btn" onClick={() => setTall(!tall)} aria-label={tall ? 'Make the AI panel smaller' : 'Make the AI panel bigger'}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d={tall ? 'M6 9l6 6 6-6' : 'M6 15l6-6 6 6'} />
          </svg>
        </button>
        <button type="button" className="icon-btn" onClick={() => setOpen(false)} aria-label="Close AI">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden>
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </div>

      <div className="aidock-body" ref={body}>
        {msgs.length === 0 && (
          <>
            <p className="muted small">Ask about anything on this screen, or describe a ticket and I&apos;ll build it. Tap Track this bet on any ticket you want on your Record.</p>
            <div className="starters">
              {screen.starters.map((s) => (
                <button type="button" key={s} className="starter" onClick={() => send(s)}>
                  {s}
                </button>
              ))}
            </div>
          </>
        )}
        {msgs.map((m, i) => (
          <div key={i} className={`bubble ${m.role}`}>
            {m.role === 'assistant' ? render(m.content) : m.content}
            {m.tickets?.map((t) => <TicketCard key={t.id} t={t} title="Built for you" />)}
          </div>
        ))}
        {busy && <div className="bubble assistant typing">Digging through the numbers…</div>}
      </div>

      <form className="aidock-input" onSubmit={submit}>
        <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="Ask anything about tonight" aria-label="Ask AltEdge AI" />
        <button className="btn primary" disabled={busy || !input.trim()} aria-label="Send">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M5 12h14M13 6l6 6-6 6" />
          </svg>
        </button>
      </form>
    </section>
  );
}
