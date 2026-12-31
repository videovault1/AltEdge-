'use client';
// If a screen fails to load (usually a dropped connection), show a way back instead of a blank page. The top bar
// and bottom tabs stay put because this sits inside the main layout.
import Link from 'next/link';
import { useEffect } from 'react';

export default function ScreenError({ error, retry, reset }: { error: unknown; retry?: () => void; reset?: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="stack">
      <div className="card" style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <strong>This screen didn&apos;t load.</strong>
        <p className="muted small" style={{ margin: 0 }}>
          Usually a weak connection. Your picks, tickets and challenge runs are safe.
        </p>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="btn primary" onClick={() => (retry ?? reset)?.()}>
            Try again
          </button>
          <Link href="/picks" className="btn">
            Go to Picks
          </Link>
        </div>
      </div>
    </div>
  );
}
