import { NextResponse } from 'next/server';
import { apiViewer } from '@/lib/auth';
import { startRun } from '@/lib/db';
import { runStartDay } from '@/lib/challenge';
import { CHALLENGE } from '@/lib/engine/challenge';

export const dynamic = 'force-dynamic';

/** POST { mode: 'daily' | 'custom', stake: 10 | 100 | 1000 } — start (or restart) the member's Challenge run. */
export async function POST(req: Request) {
  const v = await apiViewer();
  if (!v) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { mode?: string; stake?: number };
  const mode = body.mode === 'custom' ? 'custom' : 'daily';
  const stake = Number(body.stake);
  if (!(CHALLENGE.stakes as readonly number[]).includes(stake)) return NextResponse.json({ error: 'Pick $10, $100 or $1,000.' }, { status: 400 });
  try {
    const startedOn = await runStartDay(v.userId, mode);
    const run = await startRun(v.userId, mode, stake, startedOn);
    return NextResponse.json({ ok: true, runId: run.id, startedOn });
  } catch {
    return NextResponse.json({ error: 'Could not start it. Try again.' }, { status: 500 });
  }
}
