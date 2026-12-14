import { requireUser } from '@/lib/auth';
import { UPDATES } from '@/lib/changelog';

export const dynamic = 'force-dynamic';

/** Every change to how the app works, newest first. */
export default async function UpdatesPage() {
  await requireUser();
  return (
    <div className="stack">
      <h2>What&apos;s new</h2>
      {UPDATES.map((u) => (
        <section key={u.at} className="card stack tight">
          <span className="muted small">{new Date(u.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/New_York' })}</span>
          <strong>{u.title}</strong>
          <ul className="plain small">
            {u.items.map((i) => (
              <li key={i}>{i}</li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
