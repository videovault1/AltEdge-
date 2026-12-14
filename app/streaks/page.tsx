import { requireAccess } from '@/lib/auth';
import { Builder } from '@/components/Builder';
import { BookPicker } from '@/components/BookPicker';

export const dynamic = 'force-dynamic';

const SPORTS = ['nba', 'nfl', 'nhl', 'mix', 'mma'] as const;

/** The streak board on its own tab: live runs of hits, filtered by length (3+ to 20+), sport, side and line type. */
export default async function StreaksPage({ searchParams }: { searchParams: Promise<{ sport?: string; min?: string }> }) {
  const v = await requireAccess();
  const sp = await searchParams;
  const sport = (SPORTS as readonly string[]).includes(sp.sport ?? '') ? (sp.sport as (typeof SPORTS)[number]) : 'nba';
  const min = Number(sp.min) || 3;
  return (
    <div className="stack">
      <BookPicker value={v.profile.sportsbook ?? null} compact />
      <Builder initialTab="streaks" initialSport={sport} initialBoardMin={min} />
    </div>
  );
}
