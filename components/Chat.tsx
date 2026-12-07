'use client';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { TicketView } from '@/lib/view';
import { TicketCard } from './TicketCard';

interface Msg {
  role: 'user' | 'assistant';
  content: string;
  tickets?: TicketView[];
}

const STARTERS = [
  "Explain today's Safe picks",
  'Build me a 4-leg NBA ticket of alt rebound overs on players with 5+ game streaks',
  'Which team totals have the best streaks tonight?',
  'Give me a risky NFL ticket using alt receiving yards, plus money legs allowed',
  'How has Jalen Brunson done against the Celtics lately?',
  'How does this app work?',
];

/** Tiny markdown: **bold**, bullet lines, paragraphs. */
function render(text: string): ReactNode {
  const bold = (s: string, k: number) =>
    s.split(/(\*\*[^*]+\*\*)/g).map((p, i) => (p.startsWith('**') ? <strong key={`${k}-${i}`}>{p.slice(2, -2)}</strong> : p));
  const lines = text.split('\n');
  const out: ReactNode[] = [];
  let list: ReactNode[] = [];
  const flush = () => {
    if (list.length) out.push(<ul key={`u${out.length}`}>{list}</ul>);
    list = [];
  };
  lines.forEach((line, i) => {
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

export function Chat() {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    end.current?.scrollIntoView({ behavior: 'smooth' });
  }, [msgs, busy]);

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
        body: JSON.stringify({ messages: next.map(({ role, content }) => ({ role, content })) }),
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

  return (
    <div className="chat">
      {msgs.length === 0 && (
        <div className="stack">
          <h2>Ask the AI</h2>
          <p className="muted">
            It explains any pick, builds tickets to your spec (every one is tracked), and looks up matchup history on StatMuse and ESPN.
          </p>
          <div className="starters">
            {STARTERS.map((s) => (
              <button type="button" key={s} className="starter" onClick={() => send(s)}>
                {s}
              </button>
            ))}
          </div>
        </div>
      )}
      {msgs.map((m, i) => (
        <div key={i} className={`bubble ${m.role}`}>
          {m.role === 'assistant' ? render(m.content) : m.content}
          {m.tickets?.map((t) => <TicketCard key={t.id} t={t} title="Built for you" />)}
        </div>
      ))}
      {busy && <div className="bubble assistant typing">Digging through the numbers…</div>}
      <div ref={end} />
      <form className="composer" onSubmit={submit}>
        <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="Ask about a pick or describe a ticket…" />
        <button className="btn primary" disabled={busy || !input.trim()}>
          Send
        </button>
      </form>
    </div>
  );
}
