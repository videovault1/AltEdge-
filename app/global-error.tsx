'use client';
// Last-resort screen if the whole app shell fails; it brings its own page and styles.
export default function GlobalError({ retry, reset }: { error: unknown; retry?: () => void; reset?: () => void }) {
  return (
    <html lang="en">
      <body style={{ margin: 0, minHeight: '100vh', background: '#07090c', color: '#e8edf2', fontFamily: 'system-ui, -apple-system, sans-serif', display: 'grid', placeItems: 'center' }}>
        <title>AltEdge</title>
        <div style={{ maxWidth: 360, padding: 24, textAlign: 'center' }}>
          <h2 style={{ margin: '0 0 8px' }}>AltEdge hit a snag</h2>
          <p style={{ color: '#8b97a6', margin: '0 0 16px', lineHeight: 1.5 }}>Usually a weak connection. Nothing you saved was lost.</p>
          <button
            type="button"
            onClick={() => (retry ? retry() : reset ? reset() : window.location.reload())}
            style={{ background: '#5cf808', color: '#07090c', border: 0, borderRadius: 12, padding: '12px 20px', fontWeight: 800, fontSize: 15, cursor: 'pointer' }}
          >
            Try again
          </button>
        </div>
      </body>
    </html>
  );
}
