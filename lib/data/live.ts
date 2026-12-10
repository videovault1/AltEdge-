// Live game state from ESPN's public game summary: status, scores and each player's box-score line.
import { getJson } from './http';
import { statFromRow } from './espn';
import { STAT_LABELS, type Sport } from '../engine/types';

const PATH: Record<Sport, string> = { nba: 'basketball/nba', nfl: 'football/nfl', nhl: 'hockey/nhl', mma: 'mma/ufc' };
const SITE = 'https://site.api.espn.com/apis/site/v2/sports';

export interface LiveGame {
  eventId: string;
  state: 'pre' | 'in' | 'post';
  /** e.g. "Q3 4:12", "Halftime", "Final" */
  detail: string;
  /** team espn id → score */
  teams: Record<string, number>;
  /** athlete espn id → our stat key → value so far */
  players: Record<string, Record<string, number>>;
}

interface SummaryResp {
  header?: {
    competitions?: {
      status?: { type?: { state?: string; shortDetail?: string; detail?: string; completed?: boolean } };
      competitors?: { team?: { id?: string }; score?: string | number }[];
    }[];
  };
  boxscore?: {
    players?: {
      team?: { id?: string };
      statistics?: {
        name?: string;
        keys?: string[];
        athletes?: { athlete?: { id?: string }; stats?: string[]; didNotPlay?: boolean }[];
      }[];
    }[];
  };
}

// NFL box-score categories that hold the stats we price; defense/kicking also use names like "interceptions".
const NFL_CATEGORIES = new Set(['passing', 'rushing', 'receiving']);
const ALIASES: Record<string, string> = { rebounds: 'totalRebounds' };
const PLAYER_STATS = Object.keys(STAT_LABELS).filter((k) => !['margin', 'moneyline', 'team_points', 'game_points'].includes(k));

function num(v: string | undefined): number | undefined {
  if (v === undefined || v === '' || v === '--') return undefined;
  const n = Number(String(v).replace(/[^0-9.-]/g, ''));
  return Number.isFinite(n) ? n : undefined;
}

/** Turns ESPN's keys/stats arrays into named numbers; "made-attempted" style pairs are split. */
function rawStats(keys: string[], stats: string[], into: Record<string, number>) {
  keys.forEach((key, i) => {
    const value = stats[i];
    const parts = key.split(/[-/]/);
    if (parts.length > 1) {
      const vals = String(value ?? '').split(/[-/]/);
      parts.forEach((p, j) => {
        const n = num(vals[j]);
        if (n !== undefined) into[ALIASES[p] ?? p] = n;
      });
    } else {
      const n = num(value);
      if (n !== undefined) into[ALIASES[key] ?? key] = n;
    }
  });
}

export function parseSummary(sport: Sport, eventId: string, data: SummaryResp): LiveGame {
  const comp = data.header?.competitions?.[0];
  const t = comp?.status?.type;
  const state = (t?.state === 'in' || t?.state === 'post' ? t.state : 'pre') as LiveGame['state'];
  const teams: Record<string, number> = {};
  for (const c of comp?.competitors ?? []) if (c.team?.id) teams[c.team.id] = Number(c.score ?? 0) || 0;

  const raw: Record<string, Record<string, number>> = {};
  for (const side of data.boxscore?.players ?? []) {
    for (const cat of side.statistics ?? []) {
      if (sport === 'nfl' && !NFL_CATEGORIES.has(cat.name ?? '')) continue;
      for (const a of cat.athletes ?? []) {
        const id = a.athlete?.id;
        if (!id || a.didNotPlay || !a.stats?.length) continue;
        rawStats(cat.keys ?? [], a.stats, (raw[id] ??= {}));
      }
    }
  }
  const players: Record<string, Record<string, number>> = {};
  for (const [id, s] of Object.entries(raw)) {
    const out: Record<string, number> = {};
    for (const k of PLAYER_STATS) {
      const v = statFromRow(k, s);
      if (v !== undefined && Number.isFinite(v)) out[k] = v;
    }
    // A player in the box score with no recorded numbers yet has 0 so far.
    if (sport === 'nfl' && state !== 'pre') {
      for (const k of ['anytime_td', 'receptions', 'reception_yds', 'rush_yds', 'pass_yds', 'pass_tds']) out[k] ??= 0;
    }
    players[id] = out;
  }
  return { eventId, state, detail: t?.shortDetail ?? t?.detail ?? '', teams, players };
}

/** Cached for 15 seconds across all members, so many open tickets cost one ESPN call per game. */
export async function getLiveGame(sport: Sport, eventId: string): Promise<LiveGame> {
  const data = await getJson<SummaryResp>(`${SITE}/${PATH[sport]}/summary?event=${encodeURIComponent(eventId)}`, { revalidate: 15, timeoutMs: 8000 });
  return parseSummary(sport, eventId, data);
}
