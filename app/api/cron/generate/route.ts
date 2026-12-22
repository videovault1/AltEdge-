import { errText, getState, setState } from '@/lib/db';
import { notify } from '@/lib/push';
import { NextResponse } from 'next/server';
import { cronAuthorized } from '@/lib/cron';
import { generateSlate } from '@/lib/pipeline/generate';
import { generateMix } from '@/lib/pipeline/mix';
import { generateMma } from '@/lib/pipeline/mma';
import { generateLongshot } from '@/lib/pipeline/longshot';
import { generateChallenge } from '@/lib/pipeline/challenge';
import { parseSport, SLATE_SPORTS, type SlateSport } from '@/lib/engine/types';

export const maxDuration = 300;
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  if (!cronAuthorized(req)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const param = new URL(req.url).searchParams.get('sport') ?? 'nba';
  // The daily Challenge reads the sport pools, so it runs on its own schedule after them. A second run an
  // hour later (retry=1) only fills a day with no pick; a posted pick is never swapped by the cron.
  if (param === 'longshot') {
    try {
      const r = await generateLongshot();
      // The last post of the day: tell everyone with notifications on that today's picks are up (once a day).
      const key = `push_daily_${r.slateDate}`;
      if (!(await getState(key))) {
        await setState(key, { at: new Date().toISOString() });
        const odds = r.odds ? `${r.odds > 0 ? '+' : ''}${r.odds.toLocaleString('en-US')}` : null;
        await notify({
          title: "Today's picks are in",
          body: `Fresh picks, the Daily Challenge and the NBA Unders Ladder${odds ? `, plus a ${odds} Plus Money Play` : ''}.`,
          url: '/picks',
        }).catch(() => null);
      }
      return NextResponse.json({ results: [r] });
    } catch (e) {
      await setState('last_generate_longshot', { at: new Date().toISOString(), errors: [errText(e)] }).catch(() => null);
      return NextResponse.json({ results: [{ sport: param, error: errText(e) }] });
    }
  }
  if (param === 'challenge' || param === 'ladder_nba') {
    const ladder = param === 'ladder_nba' ? 'nba' : 'daily';
    try {
      return NextResponse.json({ results: [await generateChallenge({ ladder })] });
    } catch (e) {
      await setState(ladder === 'nba' ? 'last_generate_ladder_nba' : 'last_generate_challenge', { at: new Date().toISOString(), errors: [errText(e)] }).catch(() => null);
      return NextResponse.json({ results: [{ sport: param, error: errText(e) }] });
    }
  }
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
