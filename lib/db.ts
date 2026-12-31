// Reads and writes for slates, tickets and legs (server only, service-role client).
import { createHash } from 'node:crypto';
import { SPORTS, type CandidateLeg, type SlateSport, type Sport, type Ticket, type TicketStyle, type Tier } from './engine/types';
import { supabaseAdmin } from './supabase/server';
import type { BookOption } from './books';
import { bookOptions } from './engine/books';
import { etDate } from './time';

export interface LegRow {
  id: string;
  ticket_id: string;
  position: number;
  sport: Sport;
  odds_event_id: string;
  espn_event_id: string | null;
  commence_time: string;
  matchup: string;
  home_team: { espnId: string; name: string; abbr: string };
  away_team: { espnId: string; name: string; abbr: string };
  market_key: string;
  market_label: string;
  selection: string;
  line_type: string;
  subject_type: 'team' | 'game' | 'player';
  subject_name: string;
  subject_espn_id: string | null;
  stat_key: string;
  side: 'Over' | 'Under';
  line: number;
  price: number;
  book: string;
  pricing: 'book' | 'model';
  model_prob: number;
  implied_prob: number;
  edge: number;
  projection: number;
  streak: number;
  hit_l10: string;
  h2h: string;
  reasons: string[];
  flags: string[];
  result: 'pending' | 'won' | 'lost' | 'push' | 'void';
  actual: number | null;
  /** Per app (our sportsbook key): this line's price there, or that app's closest line. */
  book_odds?: Record<string, BookOption> | null;
}

export interface TicketRow {
  id: string;
  source: 'official' | 'tailored' | 'challenge' | 'challenge_mine' | 'ladder_nba' | 'longshot';
  origin: string | null;
  run_id?: string | null;
  user_id: string | null;
  slate_date: string;
  sport: SlateSport;
  tier: Tier;
  ticket_no: number;
  style?: TicketStyle | null;
  legs_count: number;
  american_odds: number;
  decimal_odds: number;
  model_prob: number;
  implied_prob: number;
  edge: number;
  summary: string | null;
  request: unknown;
  status: 'pending' | 'won' | 'lost' | 'push';
  settled_decimal: number | null;
  created_at: string;
  /** Built tickets count on the member's record only once they tap Track. */
  tracked?: boolean;
  legs?: LegRow[];
}

/** `pool`: the day's lines, to find each app's closest line when it doesn't carry this one. */
function legToRow(l: CandidateLeg, ticketId: string, position: number, pool: CandidateLeg[] = []) {
  return {
    book_odds: bookOptions(l, pool),
    ticket_id: ticketId,
    position,
    sport: l.sport,
    odds_event_id: l.oddsEventId,
    espn_event_id: l.espnEventId ?? null,
    commence_time: l.commenceTime,
    matchup: l.matchup,
    home_team: { espnId: l.homeTeam.espnId, name: l.homeTeam.name, abbr: l.homeTeam.abbr },
    away_team: { espnId: l.awayTeam.espnId, name: l.awayTeam.name, abbr: l.awayTeam.abbr },
    market_key: l.marketKey,
    market_label: l.marketLabel,
    selection: l.selection,
    line_type: l.lineType,
    subject_type: l.subjectType,
    subject_name: l.subjectName,
    subject_espn_id: l.subjectEspnId ?? null,
    stat_key: l.statKey,
    side: l.side,
    line: l.line,
    price: l.price,
    book: l.book,
    pricing: l.pricing,
    model_prob: l.modelProb,
    implied_prob: l.impliedProb,
    edge: l.edge,
    projection: l.projection,
    streak: l.streak,
    hit_l10: `${l.hitL10.hits}/${l.hitL10.games}`,
    h2h: l.h2h.games ? `${l.h2h.hits}/${l.h2h.games}` : '',
    reasons: l.reasons,
    flags: l.flags,
  };
}

function ticketFields(t: Ticket) {
  return {
    sport: t.sport,
    tier: t.tier,
    ticket_no: t.ticketNo,
    style: t.style ?? null,
    legs_count: t.legs.length,
    american_odds: t.americanOdds,
    decimal_odds: t.decimalOdds,
    model_prob: t.modelProb,
    implied_prob: t.impliedProb,
    edge: t.edge,
  };
}

/** Saves the day's pool and official tickets. Tickets with a game already started are never replaced. */
/** Readable text for any thrown value, including Supabase's plain error objects. */
export function errText(e: unknown): string {
  if (!e) return 'unknown error';
  if (e instanceof Error) return e.message;
  if (typeof e === 'object') {
    const o = e as { message?: string; details?: string; hint?: string; code?: string };
    const text = [o.message, o.details, o.hint, o.code && `(${o.code})`].filter(Boolean).join(' ');
    if (text) return text;
    try {
      return JSON.stringify(e).slice(0, 300);
    } catch {
      /* fall through */
    }
  }
  return String(e);
}

export async function saveSlate(
  sport: SlateSport,
  slateDate: string,
  pool: CandidateLeg[],
  tickets: Ticket[],
  summaries: Map<string, string>,
  notes: string[],
  events: number,
  /** Full (untrimmed) lines for each app's closest-line options; defaults to the stored pool. */
  optionsPool?: CandidateLeg[],
): Promise<{ saved: number; kept: boolean; poolError?: string }> {
  const sb = supabaseAdmin();
  // The tickets matter most: a pool save problem is reported, never allowed to block them.
  const { error: poolErr } = await sb
    .from('slate_pool')
    .upsert({ slate_date: slateDate, sport, legs: pool, events, notes, generated_at: new Date().toISOString() });
  const poolError = poolErr ? errText(poolErr) : undefined;

  const { data: existingData } = await sb
    .from('tickets')
    .select('id, legs(commence_time)')
    .eq('source', 'official')
    .eq('sport', sport)
    .eq('slate_date', slateDate);
  const existing = (existingData ?? []) as { id: string; legs?: { commence_time: string }[] }[];
  const started = existing.some((t: { legs?: { commence_time: string }[] }) =>
    (t.legs ?? []).some((l) => new Date(l.commence_time).getTime() < Date.now()),
  );
  if (started) return { saved: 0, kept: true, poolError };
  if (existing.length) {
    await sb.from('tickets').delete().in('id', existing.map((t: { id: string }) => t.id));
  }

  let saved = 0;
  for (const t of tickets) {
    const { data: row, error } = await sb
      .from('tickets')
      .insert({
        source: 'official',
        origin: 'engine',
        slate_date: slateDate,
        summary: summaries.get(`${t.tier}-${t.ticketNo}`) ?? null,
        ...ticketFields(t),
      })
      .select('id')
      .single();
    if (error || !row) throw new Error(`ticket insert failed: ${errText(error)}`);
    const { error: legErr } = await sb.from('legs').insert(t.legs.map((l, i) => legToRow(l, row.id, i, optionsPool ?? pool)));
    if (legErr) throw new Error(`leg insert failed: ${errText(legErr)}`);
    saved++;
  }
  return { saved, kept: false, poolError };
}

/**
 * Saves a built ticket as a draft: it isn't graded or counted until the member taps Track.
 * Same legs, same user, same day = one row (a repeat build returns the existing one, tracked or not).
 */
export async function saveTailored(
  userId: string,
  ticket: Ticket,
  origin: 'builder' | 'assistant',
  request: unknown,
  summary?: string,
): Promise<{ id: string; tracked: boolean }> {
  const sb = supabaseAdmin();
  const slateDate = etDate();
  const fingerprint = createHash('sha1')
    .update(ticket.legs.map((l) => l.id).sort().join(';'))
    .digest('hex');
  const { data: found } = await sb
    .from('tickets')
    .select('id, tracked')
    .eq('source', 'tailored')
    .eq('user_id', userId)
    .eq('slate_date', slateDate)
    .eq('fingerprint', fingerprint)
    .maybeSingle();
  if (found) return { id: found.id as string, tracked: found.tracked !== false };
  const { data: row, error } = await sb
    .from('tickets')
    .insert({ source: 'tailored', origin, user_id: userId, slate_date: slateDate, fingerprint, request, summary: summary ?? null, tracked: false, ...ticketFields(ticket) })
    .select('id')
    .single();
  if (error || !row) throw error ?? new Error('ticket insert failed');
  const { error: legErr } = await sb.from('legs').insert(ticket.legs.map((l, i) => legToRow(l, row.id, i)));
  if (legErr) throw legErr;
  return { id: row.id as string, tracked: false };
}

/** The member approves a built ticket: from now on it is graded and counts on their record. Only before any game starts. */
export async function trackTicket(userId: string, ticketId: string): Promise<{ ok: true } | { error: string; status: number }> {
  const sb = supabaseAdmin();
  const { data: t } = await sb
    .from('tickets')
    .select('id, user_id, source, tracked, legs(commence_time)')
    .eq('id', ticketId)
    .maybeSingle<{ id: string; user_id: string | null; source: string; tracked: boolean; legs: { commence_time: string }[] }>();
  if (!t || t.source !== 'tailored' || t.user_id !== userId) return { error: 'Not your ticket.', status: 403 };
  if (t.tracked) return { ok: true };
  if (!t.legs.length || t.legs.some((l) => new Date(l.commence_time).getTime() <= Date.now())) {
    return { error: 'Too late to track: a game on this ticket has started.', status: 400 };
  }
  const { error } = await sb.from('tickets').update({ tracked: true }).eq('id', t.id);
  return error ? { error: 'Could not track it. Try again.', status: 500 } : { ok: true };
}

/** Drafts nobody tracked, once they can't be tracked anymore (a game started) or after a week. */
export async function deleteStaleDrafts(): Promise<number> {
  const sb = supabaseAdmin();
  const { data } = await sb
    .from('tickets')
    .select('id, created_at, legs(commence_time)')
    .eq('source', 'tailored')
    .eq('tracked', false)
    .lt('created_at', new Date(Date.now() - 6 * 3600e3).toISOString())
    .limit(1000);
  const now = Date.now();
  const stale = ((data ?? []) as { id: string; created_at: string; legs: { commence_time: string }[] }[])
    .filter((t) => !t.legs.length || t.legs.some((l) => new Date(l.commence_time).getTime() <= now) || now - new Date(t.created_at).getTime() > 7 * 86400e3)
    .map((t) => t.id);
  for (let i = 0; i < stale.length; i += 200) await sb.from('tickets').delete().in('id', stale.slice(i, i + 200));
  return stale.length;
}

type Pool = { legs: CandidateLeg[]; slateDate: string | null; generatedAt: string | null };
const poolCache = new Map<Sport, { checked: number; pool: Pool }>();
const poolLoads = new Map<Sport, Promise<Pool>>();
/** How long a cached pool is trusted before a (tiny) check for a newer one. */
const POOL_RECHECK_MS = 60_000;

/** Which slate is the latest saved for a sport, without its (multi-megabyte) legs. */
async function poolHead(sport: Sport): Promise<{ slateDate: string; generatedAt: string } | null> {
  const { data } = await supabaseAdmin()
    .from('slate_pool')
    .select('slate_date, generated_at')
    .eq('sport', sport)
    .order('slate_date', { ascending: false })
    .limit(1)
    .maybeSingle();
  return data ? { slateDate: data.slate_date as string, generatedAt: data.generated_at as string } : null;
}

/**
 * Today's analysed pool for a sport (falls back to the latest slate). Kept in memory per instance and reloaded only
 * when a newer slate has been saved: a pool is several megabytes, its freshness check a few bytes. `fresh` skips the
 * time-based trust and always checks.
 */
export async function getPool(sport: SlateSport, fresh = false): Promise<Pool> {
  if (sport === 'mix') return getMixPool(fresh);
  const hit = poolCache.get(sport);
  if (hit && !fresh && Date.now() - hit.checked < POOL_RECHECK_MS) return hit.pool;
  if (hit) {
    const head = await poolHead(sport).catch(() => null);
    if (head && head.slateDate === hit.pool.slateDate && head.generatedAt === hit.pool.generatedAt) {
      hit.checked = Date.now();
      return hit.pool;
    }
  }
  // One load per sport at a time on this instance, however many requests ask at once.
  let load = poolLoads.get(sport);
  if (!load) {
    load = loadPool(sport).finally(() => poolLoads.delete(sport));
    poolLoads.set(sport, load);
  }
  const pool = await load;
  poolCache.set(sport, { checked: Date.now(), pool });
  return pool;
}

/** Every sport's latest pool, limited to games in the next 30 hours: the raw material for mixed parlays. */
async function getMixPool(fresh = false): Promise<Pool> {
  const pools = await Promise.all(SPORTS.map((s) => getPool(s, fresh).catch(() => ({ legs: [], slateDate: null, generatedAt: null }) as Pool)));
  const now = Date.now();
  const legs = pools
    .flatMap((p) => p.legs)
    .filter((l) => {
      const t = new Date(l.commenceTime).getTime();
      return t > now - 6 * 3600e3 && t < now + 30 * 3600e3;
    });
  const dates = pools.map((p) => p.slateDate).filter((d): d is string => !!d).sort();
  const gen = pools.map((p) => p.generatedAt).filter((d): d is string => !!d).sort();
  return { legs, slateDate: dates[0] ?? null, generatedAt: gen[gen.length - 1] ?? null };
}

async function loadPool(sport: Sport): Promise<Pool> {
  const sb = supabaseAdmin();
  const { data } = await sb
    .from('slate_pool')
    .select('slate_date, legs, generated_at')
    .eq('sport', sport)
    .order('slate_date', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!data) return { legs: [], slateDate: null, generatedAt: null };
  return { legs: data.legs as CandidateLeg[], slateDate: data.slate_date as string, generatedAt: data.generated_at as string };
}

/** Slate metadata without the (large) leg pool. */
export async function getSlateMeta(sport: SlateSport): Promise<{ slateDate: string; generatedAt: string; events: number; notes: string[] } | null> {
  const { data } = await supabaseAdmin()
    .from('slate_pool')
    .select('slate_date, generated_at, events, notes')
    .eq('sport', sport)
    .order('slate_date', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!data) return null;
  return { slateDate: data.slate_date as string, generatedAt: data.generated_at as string, events: Number(data.events ?? 0), notes: (data.notes as string[]) ?? [] };
}

/**
 * Saves the day's Challenge pick (one per day). A pick whose game has started is kept as is, so the run
 * is never rewritten after the fact.
 */
/**
 * Saves the day's Challenge pick. A posted pick stays put (people may have bet it) unless `replace` is set
 * (an admin re-run), and never once one of its games has started.
 */
export async function saveChallenge(
  slateDate: string,
  t: Ticket,
  summary?: string,
  replace = false,
  pool: CandidateLeg[] = [],
  ladder: DailyPost = 'daily',
): Promise<{ saved: boolean; kept: boolean }> {
  const sb = supabaseAdmin();
  const { data: existing } = await sb
    .from('tickets')
    .select('id, legs(commence_time)')
    .eq('source', LADDER_SOURCE[ladder])
    .eq('slate_date', slateDate)
    .maybeSingle<{ id: string; legs?: { commence_time: string }[] }>();
  if (existing) {
    if (!replace || (existing.legs ?? []).some((l) => new Date(l.commence_time).getTime() < Date.now())) return { saved: false, kept: true };
    await sb.from('tickets').delete().eq('id', existing.id);
  }
  const { data: row, error } = await sb
    .from('tickets')
    .insert({ source: LADDER_SOURCE[ladder], origin: 'engine', slate_date: slateDate, summary: summary ?? null, ...ticketFields(t) })
    .select('id')
    .single();
  if (error || !row) throw new Error(`challenge insert failed: ${errText(error)}`);
  const { error: legErr } = await sb.from('legs').insert(t.legs.map((l, i) => legToRow(l, row.id, i, pool)));
  if (legErr) throw new Error(`challenge legs insert failed: ${errText(legErr)}`);
  return { saved: true, kept: false };
}

/** Challenge picks, newest first. */
/** Which daily ladder: the Daily Challenge (all sports) or the NBA Unders Ladder. */
export type Ladder = 'daily' | 'nba';
/** A once-a-day engine post: one of the ladders, or the Plus Money Play. */
export type DailyPost = Ladder | 'longshot';
export const LADDER_SOURCE: Record<DailyPost, 'challenge' | 'ladder_nba' | 'longshot'> = { daily: 'challenge', nba: 'ladder_nba', longshot: 'longshot' };

export async function getChallengeTickets(limit = 120, ladder: DailyPost = 'daily'): Promise<TicketRow[]> {
  const sb = supabaseAdmin();
  const { data } = await sb
    .from('tickets')
    .select('*, legs(*)')
    .eq('source', LADDER_SOURCE[ladder])
    .order('slate_date', { ascending: false })
    .limit(limit);
  return sortLegs((data ?? []) as TicketRow[]);
}

export async function getOfficialTickets(sport: SlateSport, slateDate: string): Promise<TicketRow[]> {
  const sb = supabaseAdmin();
  const { data } = await sb
    .from('tickets')
    .select('*, legs(*)')
    .eq('source', 'official')
    .eq('sport', sport)
    .eq('slate_date', slateDate)
    .order('tier')
    .order('ticket_no');
  return sortLegs((data ?? []) as TicketRow[]);
}

export async function getUserTickets(userId: string, limit = 30): Promise<(TicketRow & { posted?: boolean })[]> {
  const sb = supabaseAdmin();
  const { data } = await sb
    .from('tickets')
    .select('*, legs(*)')
    .eq('source', 'tailored')
    .eq('user_id', userId)
    .eq('tracked', true)
    .order('created_at', { ascending: false })
    .limit(limit);
  const rows = sortLegs((data ?? []) as TicketRow[]) as (TicketRow & { posted?: boolean })[];
  if (rows.length) {
    const { data: posts } = await sb.from('posts').select('ticket_id').in('ticket_id', rows.map((r) => r.id));
    const posted = new Set(((posts ?? []) as { ticket_id: string }[]).map((p) => p.ticket_id));
    rows.forEach((r) => (r.posted = posted.has(r.id)));
  }
  return rows;
}

export async function getRecentOfficial(limit = 40): Promise<TicketRow[]> {
  const sb = supabaseAdmin();
  const { data } = await sb
    .from('tickets')
    .select('*, legs(*)')
    .eq('source', 'official')
    .neq('status', 'pending')
    .order('slate_date', { ascending: false })
    .limit(limit);
  return sortLegs((data ?? []) as TicketRow[]);
}

export type ResultFilter = 'won' | 'lost' | 'push';
export const HISTORY_PAGE = 20;

/** Public history of graded official tickets, newest first, filterable by tier, sport and result. */
export async function getOfficialHistory(opts: {
  tier?: Tier;
  sport?: SlateSport;
  result?: ResultFilter;
  page?: number;
  week?: { from: string; to: string };
}): Promise<{ rows: TicketRow[]; hasMore: boolean }> {
  const sb = supabaseAdmin();
  const page = Math.max(0, opts.page ?? 0);
  let q = sb.from('tickets').select('*, legs(*)').eq('source', 'official');
  if (opts.week) q = q.gte('slate_date', opts.week.from).lte('slate_date', opts.week.to);
  q = opts.result ? q.eq('status', opts.result) : q.neq('status', 'pending');
  if (opts.tier) q = q.eq('tier', opts.tier);
  if (opts.sport) q = q.eq('sport', opts.sport);
  const { data } = await q
    .order('slate_date', { ascending: false })
    .order('tier', { ascending: true })
    .order('ticket_no', { ascending: true })
    .range(page * HISTORY_PAGE, page * HISTORY_PAGE + HISTORY_PAGE); // one extra row tells us if there's more
  const rows = (data ?? []) as TicketRow[];
  return { rows: sortLegs(rows.slice(0, HISTORY_PAGE)), hasMore: rows.length > HISTORY_PAGE };
}

function sortLegs(rows: TicketRow[]): TicketRow[] {
  for (const r of rows) r.legs?.sort((a, b) => a.position - b.position);
  return rows;
}

export interface RecordLine {
  key: string;
  won: number;
  lost: number;
  push: number;
  pending: number;
  units: number; // 1 unit staked per ticket
  roi: number;
  /** Graded legs on these tickets (each leg won or lost on its own). */
  legsWon?: number;
  legsLost?: number;
  /** Average payout of the graded tickets (decimal odds), for "1 win in N breaks even". */
  avgDecimal?: number;
}

export function tally(key: string, rows: { status: string; settled_decimal: number | null; decimal_odds: number }[]): RecordLine {
  const r: RecordLine = { key, won: 0, lost: 0, push: 0, pending: 0, units: 0, roi: 0 };
  for (const t of rows) {
    if (t.status === 'won') {
      r.won++;
      r.units += Number(t.settled_decimal ?? t.decimal_odds) - 1;
    } else if (t.status === 'lost') {
      r.lost++;
      r.units -= 1;
    } else if (t.status === 'push') r.push++;
    else r.pending++;
  }
  const staked = r.won + r.lost;
  r.roi = staked ? r.units / staked : 0;
  return r;
}

/**
 * Pick tracking for one week (Mon–Sun ET slates): tickets by tier, how many of their legs hit,
 * and the member's own tracked builds. Records are shown week by week; nothing is deleted.
 */
export async function getRecord(userId: string | undefined, week: { from: string; to: string }) {
  const sb = supabaseAdmin();
  const { data: tickets } = await sb
    .from('tickets')
    .select('id, source, user_id, tier, status, settled_decimal, decimal_odds, origin, tracked')
    .gte('slate_date', week.from)
    .lte('slate_date', week.to)
    .limit(10000);
  const all = (tickets ?? []) as { id: string; source: string; user_id: string | null; tier: string; status: string; settled_decimal: number | null; decimal_odds: number; origin: string | null; tracked: boolean | null }[];
  const official = all.filter((t) => t.source === 'official');
  // A member's record counts only the builds they chose to track. Other members' builds are never read.
  const mine = userId ? all.filter((t) => t.source === 'tailored' && t.tracked !== false && t.user_id === userId) : [];

  // Every graded leg on these tickets.
  const ids = [...official, ...mine].map((t) => t.id);
  const legs: { stat_key: string; line_type: string; result: string; ticket_id: string }[] = [];
  for (let i = 0; i < ids.length; i += 300) {
    const { data } = await sb.from('legs').select('stat_key, line_type, result, ticket_id').in('ticket_id', ids.slice(i, i + 300)).in('result', ['won', 'lost']);
    legs.push(...((data ?? []) as typeof legs));
  }
  const legsOf = (rows: { id: string }[]) => {
    const set = new Set(rows.map((t) => t.id));
    const mineLegs = legs.filter((l) => set.has(l.ticket_id));
    return { legsWon: mineLegs.filter((l) => l.result === 'won').length, legsLost: mineLegs.filter((l) => l.result === 'lost').length };
  };
  const line = (key: string, rows: typeof all): RecordLine => {
    const graded = rows.filter((t) => t.status === 'won' || t.status === 'lost');
    const avgDecimal = graded.length ? graded.reduce((s, t) => s + Number(t.decimal_odds), 0) / graded.length : undefined;
    return { ...tally(key, rows), ...legsOf(rows), avgDecimal };
  };

  const officialIds = new Set(official.map((t) => t.id));
  const byStat = new Map<string, { won: number; lost: number }>();
  for (const l of legs) {
    if (!officialIds.has(l.ticket_id)) continue;
    const k = `${l.stat_key}|${l.line_type}`;
    const v = byStat.get(k) ?? { won: 0, lost: 0 };
    if (l.result === 'won') v.won++;
    else v.lost++;
    byStat.set(k, v);
  }
  const officialLegs = legsOf(official);

  return {
    week,
    byTier: (['super_safe', 'safe', 'risky', 'very_risky'] as const).map((tier) => line(tier, official.filter((t) => t.tier === tier))),
    officialLegs,
    tailoredMine: userId ? line('mine', mine) : undefined,
    legStats: [...byStat.entries()]
      .map(([k, v]) => ({ statKey: k.split('|')[0], lineType: k.split('|')[1], ...v }))
      .sort((a, b) => b.won + b.lost - (a.won + a.lost)),
  };
}

export async function setState(key: string, value: unknown) {
  await supabaseAdmin().from('app_state').upsert({ key, value, updated_at: new Date().toISOString() });
}

export async function getState<T>(key: string): Promise<T | null> {
  const { data } = await supabaseAdmin().from('app_state').select('value').eq('key', key).maybeSingle();
  return (data?.value as T) ?? null;
}

// ---------- members' own Challenge runs ----------

export interface ChallengeRunRow {
  id: string;
  user_id: string;
  mode: 'daily' | 'custom';
  ladder: Ladder;
  stake: number;
  started_on: string;
  ended: boolean;
  created_at: string;
}

/** The member's current run (the latest one they haven't restarted), won, lost or still going. */
export async function getOpenRun(userId: string, ladder: Ladder = 'daily'): Promise<ChallengeRunRow | null> {
  const { data } = await supabaseAdmin()
    .from('challenge_runs')
    .select('*')
    .eq('user_id', userId)
    .eq('ladder', ladder)
    .eq('ended', false)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle<ChallengeRunRow>();
  return data ? { ...data, stake: Number(data.stake) } : null;
}

/** Past runs, newest first. */
export async function getRuns(userId: string, limit = 20): Promise<ChallengeRunRow[]> {
  const { data } = await supabaseAdmin()
    .from('challenge_runs')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(limit);
  return ((data ?? []) as ChallengeRunRow[]).map((r) => ({ ...r, stake: Number(r.stake) }));
}

/** Starts a run (closing any open one: a lost run stays on screen until the member starts again). */
export async function startRun(
  userId: string,
  mode: 'daily' | 'custom',
  stake: number,
  startedOn: string,
  ladder: Ladder = 'daily',
): Promise<ChallengeRunRow> {
  const sb = supabaseAdmin();
  await sb.from('challenge_runs').update({ ended: true, ended_at: new Date().toISOString() }).eq('user_id', userId).eq('ladder', ladder).eq('ended', false);
  const { data, error } = await sb
    .from('challenge_runs')
    .insert({ user_id: userId, mode: ladder === 'nba' ? 'daily' : mode, stake, started_on: startedOn, ladder })
    .select('*')
    .single<ChallengeRunRow>();
  if (error || !data) throw new Error(`could not start the run: ${errText(error)}`);
  return { ...data, stake: Number(data.stake) };
}

/** The member's own Challenge picks for one run, newest first. */
export async function getMyChallengeTickets(userId: string, runId: string): Promise<TicketRow[]> {
  const { data } = await supabaseAdmin()
    .from('tickets')
    .select('*, legs(*)')
    .eq('source', 'challenge_mine')
    .eq('user_id', userId)
    .eq('run_id', runId)
    .order('slate_date', { ascending: false })
    .limit(400);
  return sortLegs((data ?? []) as TicketRow[]);
}

/** The member's own pick for a day (any run). */
export async function getMyChallengeTicket(userId: string, slateDate: string): Promise<TicketRow | null> {
  const { data } = await supabaseAdmin()
    .from('tickets')
    .select('*, legs(*)')
    .eq('source', 'challenge_mine')
    .eq('user_id', userId)
    .eq('slate_date', slateDate)
    .maybeSingle();
  return data ? sortLegs([data as TicketRow])[0] : null;
}

/** Saves (or swaps, before any of its games start) the member's own pick for the day. */
export async function saveMyChallenge(
  userId: string,
  runId: string,
  slateDate: string,
  t: Ticket,
  pool: CandidateLeg[],
): Promise<{ id: string } | { error: string }> {
  const sb = supabaseAdmin();
  const existing = await getMyChallengeTicket(userId, slateDate);
  if (existing) {
    if ((existing.legs ?? []).some((l) => new Date(l.commence_time).getTime() <= Date.now())) {
      return { error: "Today's pick is locked: one of its games has started." };
    }
    await sb.from('tickets').delete().eq('id', existing.id);
  }
  const { data: row, error } = await sb
    .from('tickets')
    .insert({ source: 'challenge_mine', origin: 'builder', user_id: userId, run_id: runId, slate_date: slateDate, tracked: true, ...ticketFields(t) })
    .select('id')
    .single();
  if (error || !row) return { error: `Could not save it: ${errText(error)}` };
  const { error: legErr } = await sb.from('legs').insert(t.legs.map((l, i) => legToRow(l, row.id, i, pool)));
  if (legErr) {
    await sb.from('tickets').delete().eq('id', row.id);
    return { error: `Could not save it: ${errText(legErr)}` };
  }
  return { id: row.id as string };
}

/** The member's sportsbook app (null = best price anywhere). */
export async function setSportsbook(userId: string, book: string | null): Promise<void> {
  const { error } = await supabaseAdmin().from('profiles').update({ sportsbook: book }).eq('id', userId);
  if (error) throw new Error(errText(error));
}
