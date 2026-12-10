import { errText, setState } from '@/lib/db';
import { NextResponse } from 'next/server';
import { cronAuthorized } from '@/lib/cron';
import { generateSlate } from '@/lib/pipeline/generate';
import { generateMix } from '@/lib/pipeline/mix';
import { generateMma } from '@/lib/pipeline/mma';
import { parseSport, SLATE_SPORTS, type SlateSport } from '@/lib/engine/types';

export const maxDuration = 300;
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  if (!cronAuthorized(req)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const param = new URL(req.url).searchParams.get('sport') ?? 'nba';
  // 'all' runs every sport, then the mixed tickets from their pools.
  const sports: SlateSport[] = param === 'all' ? SLATE_SPORTS : [parseSport(param)];
  const results = [];
  for (const s of sports) {
    try {
      results.push(s === 'mix' ? await generateMix() : s === 'mma' ? await generateMma() : await generateSlate(s));
    } catch (e) {
      results.push({ sport: s, error: errText(e) });
      await setState(`last_generate_${s}`, { at: new Date().toISOString(), errors: [errText(e)] }).catch(() => null);
    }
  }
  return NextResponse.json({ results });
}
