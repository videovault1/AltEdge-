'use client';
import Link from 'next/link';
import { useState } from 'react';
import type { Update } from '@/lib/changelog';

/** Shown once after a change to how the app works; "Got it" hides it on every device. */
export function WhatsNew({ updates }: { updates: Update[] }) {
  const [open, setOpen] = useState(updates.length > 0);
  if (!open) return null;
  function dismiss() {
    setOpen(false);
    void fetch('/api/profile/seen', { method: 'POST' }).catch(() => null);
  }
  return (
    <section className="card whats-new stack tight" aria-label="What's new">
      <div className="row between">
        <span className="eyebrow">What&apos;s new</span>
        <button type="button" className="link small" onClick={dismiss} aria-label="Dismiss">
          ✕
        </button>
      </div>
      {updates.map((u) => (
        <div key={u.at} className="stack tight">
          <strong>{u.title}</strong>
          <ul className="plain small">
            {u.items.map((i) => (
              <li key={i}>{i}</li>
            ))}
          </ul>
        </div>
      ))}
      <div className="row wrap">
        <button type="button" className="btn primary small" onClick={dismiss}>
          Got it
        </button>
        <Link className="small" href="/updates">
          All updates
        </Link>
      </div>
    </section>
  );
}
