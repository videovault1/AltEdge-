// Mixed-sport official parlays: built from every sport's analysed pool after their daily runs.
import { buildAllTickets } from '../engine/tiers';
import { getPool, saveSlate, setState } from '../db';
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

  const tickets = pool.length ? buildAllTickets('mix', pool) : [];
  const summaries = await narrateTickets(tickets).catch((e) => {
    errors.push(`narrate: ${e instanceof Error ? e.message : e}`);
    return new Map<string, string>();
  });
  // The mix slate stores no pool of its own (Build reads each sport's pool), only its tickets and game count.
  const { saved, kept, poolError } = tickets.length
    ? await saveSlate('mix', slateDate, [], tickets, summaries, [], events)
    : { saved: 0, kept: false, poolError: undefined };
  if (poolError) errors.push(poolError);
  const result: MixResult = { sport: 'mix', slateDate, events, legs: pool.length, tickets: saved, kept, errors };
  await setState('last_generate_mix', { at: new Date().toISOString(), ...result, sports });
  return result;
}
