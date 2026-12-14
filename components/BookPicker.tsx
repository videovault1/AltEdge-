'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { SPORTSBOOKS } from '@/lib/books';

/** "My sportsbook": picks, Build and the Challenge use this app's lines and prices. Changeable any time. */
export function BookPicker({ value, compact = false }: { value: string | null; compact?: boolean }) {
  const router = useRouter();
  const [book, setBook] = useState(value ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function change(next: string) {
    const prev = book;
    setBook(next);
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch('/api/profile/book', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ book: next || null }),
      });
      if (!res.ok) throw new Error();
      router.refresh();
    } catch {
      setBook(prev);
      setErr('Could not save. Try again.');
    }
    setBusy(false);
  }
  return (
    <label className={`book-picker ${compact ? 'compact' : ''}`}>
      <span>{compact ? 'My app' : 'My sportsbook'}</span>
      <select value={book} disabled={busy} onChange={(e) => change(e.target.value)} aria-label="My sportsbook">
        <option value="">Any app (best price)</option>
        {SPORTSBOOKS.map((b) => (
          <option key={b.key} value={b.key}>
            {b.name}
          </option>
        ))}
      </select>
      {err && <span className="notice small">{err}</span>}
    </label>
  );
}
