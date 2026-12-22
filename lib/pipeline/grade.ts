// Grades every pending leg (official and tailored) once its game is final, then settles tickets.
import type { Sport } from '../engine/types';
import { americanToDecimal } from '../engine/math';
import { currentSeason, getPlayerGames, getScoreboard, statFromRow, type ScoreboardGame } from '../data/espn';
import { supabaseAdmin } from '../supabase/server';
import { deleteStaleDrafts, errText, setState, type LegRow } from '../db';
import { notify } from '../push';
import { etCompact } from '../time';
import { getBoutResult, type BoutResult } from '../data/mma';
import { gradeMmaLeg } from '../engine/mma';

const FINAL_AFTER_MS: Record<Sport, number> = { nba: 2.75 * 3600e3, nfl: 3.5 * 3600e3, nhl: 3 * 3600e3, mma: 0.5 * 3600e3 };
const VOID_AFTER_MS = 48 * 3600e3;

function settle(actual: number, line: number, side: 'Over' | 'Under'): 'won' | 'lost' | 'push' {
  if (actual === line) return 'push';
  return (side === 'Over' ? actual > line : actual < line) ? 'won' : 'lost';
}

export async function gradePending(): Promise<{ graded: number; voided: number; tickets: number; errors: string[] }> {
  const sb = supabaseAdmin();
  const errors: string[] = [];
  const now = Date.now();
  const { data } = await sb
    .from('legs')
    .select('*')
    .eq('result', 'pending')
    .lt('commence_time', new Date(now - FINAL_AFTER_MS.nba).toISOString())
    .limit(3000);
  // Only tickets that count: official ones and builds the member chose to track (drafts are skipped).
  const pending = (data ?? []) as LegRow[];
  const ticketIds = [...new Set(pending.map((l) => l.ticket_id))];
  const tracked = new Set<string>();
  for (let i = 0; i < ticketIds.length; i += 300) {
    const { data: rows } = await sb.from('tickets').select('id').in('id', ticketIds.slice(i, i + 300)).eq('tracked', true);
    for (const r of (rows ?? []) as { id: string }[]) tracked.add(r.id);
  }
  const legs = pending.filter((l) => tracked.has(l.ticket_id));

  const boardCache = new Map<string, Promise<ScoreboardGame[]>>();
  const board = (sport: Sport, day: string) => {
    const k = `${sport}|${day}`;
    if (!boardCache.has(k)) boardCache.set(k, getScoreboard(sport, day).catch(() => []));
    return boardCache.get(k)!;
  };

  const boutCache = new Map<string, Promise<BoutResult | undefined>>();
  const bout = (ref: string) => {
    if (!boutCache.has(ref)) boutCache.set(ref, getBoutResult(ref).catch(() => undefined));
    return boutCache.get(ref)!;
  };

  let graded = 0;
  let voided = 0;
  const touched = new Set<string>();

  for (const leg of legs) {
    try {
      const started = new Date(leg.commence_time).getTime();
      if (now - started < FINAL_AFTER_MS[leg.sport]) continue;

      if (leg.sport === 'mma') {
        // Fights: ESPN's bout result (winner, method, when it ended). Cancelled fights are void.
        const r = leg.espn_event_id ? await bout(leg.espn_event_id) : undefined;
        const g = r
          ? gradeMmaLeg({ statKey: leg.stat_key, side: leg.side, line: Number(leg.line), subjectId: leg.subject_espn_id }, r)
          : undefined;
        const result = g?.result ?? (now - started > VOID_AFTER_MS ? 'void' : undefined);
        if (!result) continue;
        await sb.from('legs').update({ result, actual: g?.actual ?? null, graded_at: new Date().toISOString() }).eq('id', leg.id);
        touched.add(leg.ticket_id);
        if (result === 'void') voided++;
        else graded++;
        continue;
      }

      const days = [etCompact(new Date(started)), etCompact(new Date(started + 86400e3))];
      const games = (await Promise.all(days.map((d) => board(leg.sport, d)))).flat();
      const game =
        games.find((g) => leg.espn_event_id && g.eventId === leg.espn_event_id) ??
        games.find((g) => g.home.id === leg.home_team?.espnId && g.away.id === leg.away_team?.espnId);

      let result: LegRow['result'] | undefined;
      let actual: number | null = null;

      if (!game || !game.completed) {
        if (now - started > VOID_AFTER_MS) result = 'void';
      } else if (leg.subject_type === 'player') {
        const season = currentSeason(leg.sport, new Date(started));
        const logs = leg.subject_espn_id ? await getPlayerGames(leg.sport, leg.subject_espn_id, season) : [];
        const row = logs.find((g) => g.eventId === game.eventId);
        const v = row ? statFromRow(leg.stat_key, row.stats) : undefined;
        if (v === undefined) {
          // Did not play (or stat unavailable): books void these.
          result = now - started > 12 * 3600e3 ? 'void' : undefined;
        } else {
          actual = v;
          result = settle(v, Number(leg.line), leg.side);
        }
      } else {
        const subjectId = leg.subject_espn_id;
        const mine = game.home.id === subjectId ? game.home : game.away;
        const theirs = game.home.id === subjectId ? game.away : game.home;
        if (leg.stat_key === 'game_points') actual = game.home.score + game.away.score;
        else if (leg.stat_key === 'team_points') actual = mine.score;
        else if (leg.stat_key === 'margin') actual = mine.score - theirs.score;
        if (actual !== null && Number.isFinite(actual)) result = settle(actual, Number(leg.line), leg.side);
      }

      if (!result) continue;
      await sb.from('legs').update({ result, actual, graded_at: new Date().toISOString() }).eq('id', leg.id);
      touched.add(leg.ticket_id);
      if (result === 'void') voided++;
      else graded++;
    } catch (e) {
      errors.push(`${leg.selection}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  // Settle tickets whose legs are all graded (or any leg lost).
  const { data: openTickets } = await sb
    .from('tickets')
    .select('id, source, user_id, tracked, american_odds, legs(result, price)')
    .eq('status', 'pending')
    .limit(2000);
  let settled = 0;
  for (const t of (openTickets ?? []) as {
    id: string;
    source: string;
    user_id: string | null;
    tracked: boolean | null;
    american_odds: number;
    legs: { result: string; price: number }[];
  }[]) {
    const rs = t.legs ?? [];
    if (!rs.length) continue;
    let status: 'won' | 'lost' | 'push' | undefined;
    let settledDecimal: number | null = null;
    if (rs.some((l) => l.result === 'lost')) status = 'lost';
    else if (rs.every((l) => l.result !== 'pending')) {
      const live = rs.filter((l) => l.result === 'won');
      if (!live.length) status = 'push';
      else {
        status = 'won';
        // Pushed / voided legs drop out and the payout is recalculated without them.
        settledDecimal = live.reduce((d, l) => d * americanToDecimal(l.price), 1);
      }
    }
    if (!status) continue;
    await sb
      .from('tickets')
      .update({ status, settled_decimal: settledDecimal, graded_at: new Date().toISOString() })
      .eq('id', t.id);
    settled++;
    // A member's own tracked ticket (or own Challenge pick) hit: tell them.
    if (status === 'won' && t.user_id && (t.source === 'challenge_mine' || (t.source === 'tailored' && t.tracked !== false))) {
      const odds = `${t.american_odds > 0 ? '+' : ''}${t.american_odds}`;
      await notify({
        userId: t.user_id,
        title: t.source === 'challenge_mine' ? 'Your Challenge pick won' : 'Your ticket hit',
        body: t.source === 'challenge_mine' ? `Today's pick at ${odds} cashed. Your run keeps going.` : `Your ${rs.length}-leg ticket at ${odds} won.`,
        url: t.source === 'challenge_mine' ? '/challenge' : '/record',
      }).catch(() => null);
    }
  }

  const draftsCleared = await deleteStaleDrafts().catch((e) => (errors.push(`drafts: ${errText(e)}`), 0));
  await setState('last_grade', { at: new Date().toISOString(), graded, voided, tickets: settled, errors: errors.slice(0, 20), touched: touched.size, draftsCleared });
  return { graded, voided, tickets: settled, errors };
}
