/** Instant placeholder while a screen's data loads (shown by each route's loading.tsx). */
export function ScreenSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="stack" aria-busy="true" aria-label="Loading">
      <div className="sk" style={{ height: 34, width: '55%' }} />
      <div className="sk" style={{ height: 58 }} />
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="sk" style={{ height: i === 0 ? 150 : 96 }} />
      ))}
    </div>
  );
}
