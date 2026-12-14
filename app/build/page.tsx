import { requireAccess } from '@/lib/auth';
import { Builder } from '@/components/Builder';
import { BookPicker } from '@/components/BookPicker';

export const dynamic = 'force-dynamic';

export default async function BuildPage() {
  const v = await requireAccess();
  return (
    <div className="stack">
      <BookPicker value={v.profile.sportsbook ?? null} compact />
      <Builder />
    </div>
  );
}
