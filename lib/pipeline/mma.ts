// UFC / MMA lines for the Build tab: upcoming fights (The Odds API) matched to ESPN cards,
// each fighter's record and recent fights, then priced legs saved as the MMA pool.
// No official tickets are ever made for MMA.
import type { CandidateLeg } from '../engine/types';
import { buildMmaCandidates, type MmaFighter } from '../engine/mma';
import { boutRef, getFighter, getFightOdds, getMmaCards, matchBout, MMA_LEAGUES, type EspnBout, type FightOdds } from '../data/mma';
import { lastQuota } from '../data/oddsapi';
import { mapLimit } from '../data/http';
import { errText, saveSlate, setState } from '../db';
import { etCompact, etDate } from '../time';

/** Fights this far ahead are studied (cards are weekly). */
const WINDOW_DAYS = 8;
const MAX_FIGHTS = 40;

export interface MmaResult {
  sport: 'mma';
  slateDate: string;
  events: number;
  analysed: number;
  legs: number;
  tickets: 0;
  creditsUsed: number;
  errors: string[];
}

function keepInPool(l: CandidateLeg): boolean {
  return l.price >= -2500 && l.price <= 2500 && l.edge > -0.15 && l.modelProb >= 0.05;
}

export async function generateMma(): Promise<MmaResult> {
  const errors: string[] = [];
  const now = Date.now();
  const done = async (r: Omit<MmaResult, 'sport' | 'tickets' | 'errors'>, extra: Record<string, unknown> = {}) => {
    const result: MmaResult = { sport: 'mma', tickets: 0, errors, ...r };
    await setState('last_generate_mma', { at: new Date().toISOString(), mode: 'paid', ...result, quota: lastQuota, ...extra });
    return result;
  };

  // 1. Every fight with posted odds in the next week (one request, 2 credits).
  let fights: FightOdds[] = [];
  try {
    fights = (await getFightOdds())
      .filter((f) => {
        const t = new Date(f.commenceTime).getTime();
        return t > now && t < now + WINDOW_DAYS * 86400e3;
      })
      .sort((x, y) => x.commenceTime.localeCompare(y.commenceTime))
      .slice(0, MAX_FIGHTS);
  } catch (e) {
    errors.push(`odds: ${errText(e)}`);
    return done({ slateDate: etDate(), events: 0, analysed: 0, legs: 0, creditsUsed: 0 });
  }
  if (!fights.length) return done({ slateDate: etDate(), events: 0, analysed: 0, legs: 0, creditsUsed: 2 });

  // 2. ESPN's cards for the same days (UFC and PFL), for fighter ids, scheduled rounds and grading.
  const from = etCompact(new Date(now - 86400e3));
  const to = etCompact(new Date(now + (WINDOW_DAYS + 1) * 86400e3));
  const bouts = (
    await mapLimit(MMA_LEAGUES, 2, (lg) => getMmaCards(lg, from, to).catch((e) => (errors.push(`${lg} card: ${errText(e)}`), [] as EspnBout[])))
  ).flatMap((x) => x ?? []);

  const matched = fights
    .map((f) => ({ f, m: matchBout(f, bouts) }))
    .filter((x): x is { f: FightOdds; m: { bout: EspnBout; homeIdx: 0 | 1 } } => !!x.m && x.m.bout.state === 'pre');
  const skipped = fights.length - matched.length;
  if (skipped) errors.push(`${skipped} fight${skipped === 1 ? '' : 's'} not on ESPN's UFC/PFL cards skipped (no fight history to study or grade)`);

  // 3. Each fighter's record and recent fights.
  const ids = new Map<string, string>();
  for (const { m } of matched) for (const f of m.bout.fighters) ids.set(f.id, f.name);
  const profiles = new Map<string, MmaFighter>();
  await mapLimit([...ids], 6, async ([id, name]) => {
    profiles.set(id, await getFighter(id, name));
  });

  // 4. Price every leg.
  const pool: CandidateLeg[] = [];
  const cards = new Set<string>();
  let analysed = 0;
  for (const { f, m } of matched) {
    try {
      const home = m.bout.fighters[m.homeIdx];
      const away = m.bout.fighters[m.homeIdx === 0 ? 1 : 0];
      const a = profiles.get(home.id) ?? { id: home.id, name: home.name, history: [] };
      const b = profiles.get(away.id) ?? { id: away.id, name: away.name, history: [] };
      const legs = buildMmaCandidates({
        oddsEventId: f.id,
        espnRef: boutRef(m.bout),
        commenceTime: f.commenceTime,
        scheduledRounds: m.bout.rounds,
        weightClass: m.bout.weightClass,
        a: { ...a, name: home.name },
        b: { ...b, name: away.name },
        mlA: f.ml[f.home] ?? [],
        mlB: f.ml[f.away] ?? [],
        rounds: f.rounds,
        bookTitles: f.bookTitles,
        now,
      });
      pool.push(...legs.filter(keepInPool));
      cards.add(m.bout.eventName);
      analysed++;
    } catch (e) {
      errors.push(`${f.home} vs ${f.away}: ${errText(e)}`);
    }
  }

  const first = matched[0]?.f.commenceTime ?? fights[0].commenceTime;
  const slateDate = etDate(new Date(first));
  const notes = [...cards];
  const { poolError } = await saveSlate('mma', slateDate, pool, [], new Map(), notes, matched.length);
  if (poolError) errors.push(`pool not saved: ${poolError}`);
  return done({ slateDate, events: fights.length, analysed, legs: pool.length, creditsUsed: 2 }, { cards: notes });
}
