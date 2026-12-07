import { requireAccess } from '@/lib/auth';
import { Builder } from '@/components/Builder';

export const dynamic = 'force-dynamic';

export default async function BuildPage() {
  await requireAccess();
  return <Builder />;
}
