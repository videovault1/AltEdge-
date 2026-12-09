import { errText } from '@/lib/db';
import { NextResponse } from 'next/server';
import { cronAuthorized } from '@/lib/cron';
import { gradePending } from '@/lib/pipeline/grade';

export const maxDuration = 300;
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  if (!cronAuthorized(req)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  try {
    return NextResponse.json(await gradePending());
  } catch (e) {
    return NextResponse.json({ error: errText(e) }, { status: 500 });
  }
}
