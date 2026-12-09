import { errText, setState } from '@/lib/db';
import { NextResponse } from 'next/server';
import { cronAuthorized } from '@/lib/cron';
import { generateSlate } from '@/lib/pipeline/generate';
import type { Sport } from '@/lib/engine/types';

export const maxDuration = 300;
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  if (!cronAuthorized(req)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const param = new URL(req.url).searchParams.get('sport') ?? 'nba';
  const sports: Sport[] = param === 'all' ? ['nba', 'nfl'] : [param === 'nfl' ? 'nfl' : 'nba'];
  const results = [];
  for (const s of sports) {
    try {
      results.push(await generateSlate(s));
    } catch (e) {
      results.push({ sport: s, error: errText(e) });
      await setState(`last_generate_${s}`, { at: new Date().toISOString(), errors: [errText(e)] }).catch(() => null);
    }
  }
  return NextResponse.json({ results });
}
