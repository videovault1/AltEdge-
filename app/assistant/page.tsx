import { requireAccess } from '@/lib/auth';
import { Chat } from '@/components/Chat';

export const dynamic = 'force-dynamic';

export default async function AssistantPage() {
  await requireAccess();
  return <Chat />;
}
