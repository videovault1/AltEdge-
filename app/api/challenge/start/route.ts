import { NextResponse } from 'next/server';
import { apiViewer } from '@/lib/auth';
import { startRun } from '@/lib/db';
import { runStartDay } from '@/lib/challenge';
import { CHALLENGE } from '@/lib/engine/challenge';

export const dynamic = 'force-dynamic';

/** POST { ladder: 'daily' | 'nba', mode: 'daily' | 'custom', stake: 10 | 100 | 1000 } — start (or restart) a run on that ladder. */
export async function POST(req: Request) {
  const v = await apiViewer();
  if (!v) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { mode?: string; stake?: number; ladder?: string };
  const ladder = body.ladder === 'nba' ? 'nba' : 'daily';
  // The NBA ladder only follows its daily pick.
  const mode = body.mode === 'custom' && ladder === 'daily' ? 'custom' : 'daily';
  const stake = Number(body.stake);
  if (!(CHALLENGE.stakes as readonly number[]).includes(stake)) return NextResponse.json({ error: 'Pick $10, $100 or $1,000.' }, { status: 400 });
  try {
    const startedOn = await runStartDay(v.userId, mode, ladder);
    const run = await startRun(v.userId, mode, stake, startedOn, ladder);
    return NextResponse.json({ ok: true, runId: run.id, startedOn });
  } catch {
    return NextResponse.json({ error: 'Could not start it. Try again.' }, { status: 500 });
  }
}
