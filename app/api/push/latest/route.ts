import { NextResponse } from 'next/server';
import { getViewer } from '@/lib/auth';
import { latestMessage } from '@/lib/push';

export const dynamic = 'force-dynamic';

/** What the service worker shows when a push arrives: the newest message for this member. */
export async function GET() {
  const v = await getViewer();
  if (!v) return NextResponse.json(null);
  return NextResponse.json(await latestMessage(v.userId));
}
