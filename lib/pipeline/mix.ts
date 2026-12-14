// Mixed-sport official parlays: built from every sport's analysed pool after their daily runs.
import { addExposure, buildAllTickets, newExposure } from '../engine/tiers';
import { SPORTS } from '../engine/types';
import { getOfficialTickets, getPool, saveSlate, setState } from '../db';
import { narrateTickets } from './narrate';
import { etDate } from '../time';

export interface MixResult {
  sport: 'mix';
  slateDate: string;
  events: number;
  legs: number;
  tickets: number;
  kept?: boolean;
  errors: string[];
}

export async function generateMix(): Promise<MixResult> {
  const errors: string[] = [];
  const now = Date.now();
  const pool = (await getPool('mix', true)).legs.filter((l) => new Date(l.commenceTime).getTime() > now);
  const first = pool.reduce((min, l) => Math.min(min, new Date(l.commenceTime).getTime()), Infinity);
  const slateDate = etDate(Number.isFinite(first) ? new Date(first) : new Date());
  const events = new Set(pool.map((l) => l.oddsEventId)).size;
  const sports = [...new Set(pool.map((l) => l.sport))];
  if (sports.length < 2) errors.push(`only ${sports[0]?.toUpperCase() ?? 'no'} games are posted right now, so mixed tickets use one sport`);

  // Lines already on today's NBA / NFL / NHL tickets: Mix uses other players first, a different line if it
  // must reuse one, and the exact same line only when nothing else is left (shared legs sink tickets together).
  const exposure = newExposure();
  const days = [...new Set(pool.map((l) => etDate(new Date(l.commenceTime))))];
  for (const sport of SPORTS) {
    for (const day of days) {
      for (const t of await getOfficialTickets(sport, day).catch(() => [])) {
        addExposure(
          exposure,
          (t.legs ?? []).map((l) => ({ oddsEventId: l.odds_event_id, subjectName: l.subject_name, statKey: l.stat_key, side: l.side, line: Number(l.line), sport: l.sport })),
        );
      }
    }
  }
  const tickets = pool.length ? buildAllTickets('mix', pool, exposure) : [];
  const summaries = await narrateTickets(tickets).catch((e) => {
    errors.push(`narrate: ${e instanceof Error ? e.message : e}`);
    return new Map<string, string>();
  });
  // The mix slate stores no pool of its own (Build reads each sport's pool), only its tickets and game count.
  const { saved, kept, poolError } = tickets.length
    ? await saveSlate('mix', slateDate, [], tickets, summaries, [], events, pool)
    : { saved: 0, kept: false, poolError: undefined };
  if (poolError) errors.push(poolError);
  const result: MixResult = { sport: 'mix', slateDate, events, legs: pool.length, tickets: saved, kept, errors };
  await setState('last_generate_mix', { at: new Date().toISOString(), ...result, sports });
  return result;
}
