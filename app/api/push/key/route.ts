import { NextResponse } from 'next/server';
import { vapidKeys } from '@/lib/push';

export const dynamic = 'force-dynamic';

/** The public VAPID key the browser needs to subscribe. */
export async function GET() {
  return NextResponse.json({ publicKey: (await vapidKeys()).publicKey });
}
