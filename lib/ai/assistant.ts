// The in-app assistant: explains picks, guides users around the app, and builds tailored
// tickets from today's analysed lines. Uses web search (StatMuse, ESPN...) for extra matchup facts.
import { parseSport, SPORT_LABEL, type CandidateLeg, type Ticket } from '../engine/types';
import { STAT_LABELS } from '../engine/types';
import { buildCustomTicket, filterPool, ladderFor, streakBoard, TIERS, type CustomRequest } from '../engine/tiers';
import { getOfficialTickets, getPool, getRecord, getSlateMeta, saveTailored } from '../db';
import { claude, textOf, type Block, type Message } from './claude';
import { etDate, etWeek } from '../time';
import { getChallengeState } from '../challenge';
import type { Sportsbook } from '../books';
import type { Viewer } from '../auth';
import { buildQuota, limitMessage, recordBuild } from '../limits';
import { poolAtBook } from '../engine/books';

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface AssistantReply {
  text: string;
  tickets: (Ticket & { id: string; tracked: boolean })[];
}

const STAT_KEYS = Object.keys(STAT_LABELS);

const filterProps = {
  sport: {
    type: 'string',
    enum: ['nba', 'nfl', 'nhl', 'mix', 'mma'],
    description: 'mix = NBA/NFL/NHL together (mixed-sport parlays). mma = UFC/MMA fights (Build only, no official picks).',
  },
  stat_keys: { type: 'array', items: { type: 'string', enum: STAT_KEYS }, description: 'Line types to target. margin = spread/moneyline.' },
  line_types: { type: 'array', items: { type: 'string', enum: ['main', 'alt'] } },
  side: { type: 'string', enum: ['Over', 'Under'] },
  teams: { type: 'array', items: { type: 'string' }, description: 'Team abbreviations or names' },
  players: { type: 'array', items: { type: 'string' } },
  min_streak: { type: 'integer', minimum: 0 },
  min_h2h_rate: { type: 'number', minimum: 0, maximum: 1, description: 'Minimum head-to-head clear rate (needs 2+ meetings)' },
  min_leg_prob: { type: 'number', minimum: 0, maximum: 1 },
  max_leg_prob: { type: 'number', minimum: 0, maximum: 1 },
  min_price: { type: 'integer', description: 'Per-leg American odds floor, e.g. -400' },
  max_price: { type: 'integer', description: 'Per-leg American odds ceiling, e.g. 300' },
} as const;

const TOOLS = [
  {
    name: 'get_official_picks',
    description: "Today's official tickets (2 per tier) with every leg's reasoning.",
    input_schema: {
      type: 'object',
      properties: { sport: filterProps.sport, tier: { type: 'string', enum: ['super_safe', 'safe', 'risky', 'very_risky'] } },
      required: ['sport'],
    },
  },
  {
    name: 'search_lines',
    description: "Search today's analysed lines (main + alternate) with filters. Returns the best matches with model probability, edge, hit rates, streaks and head-to-head.",
    input_schema: {
      type: 'object',
      properties: { ...filterProps, sort: { type: 'string', enum: ['probability', 'edge', 'payout', 'streak'] }, limit: { type: 'integer', maximum: 25 } },
      required: ['sport'],
    },
  },
  {
    name: 'streak_board',
    description: 'For each active streak today, the highest-paying alt line where the streak still holds, the safest rung, and the main line.',
    input_schema: { type: 'object', properties: { ...filterProps, limit: { type: 'integer', maximum: 20 } }, required: ['sport'] },
  },
  {
    name: 'get_ladder',
    description: 'Every line (main and alts) for one player or team stat, with hit rates and model numbers per rung.',
    input_schema: {
      type: 'object',
      properties: { sport: filterProps.sport, subject: { type: 'string', description: 'Player, team or fighter name, or "Game" for game totals (a team or fighter name also finds its game or fight lines)' }, stat_key: { type: 'string', enum: STAT_KEYS } },
      required: ['sport', 'subject', 'stat_key'],
    },
  },
  {
    name: 'build_ticket',
    description:
      "Build a tailored ticket from today's lines to the user's spec. It is shown to the user as a card with a Track this bet button; it only counts on their record if they tap Track (before the first game starts).",
    input_schema: {
      type: 'object',
      properties: { ...filterProps, legs: { type: 'integer', minimum: 1, maximum: 15 }, sort: { type: 'string', enum: ['probability', 'edge', 'payout', 'streak'] }, max_per_game: { type: 'integer', minimum: 1, maximum: 4 } },
      required: ['sport', 'legs'],
    },
  },
  {
    name: 'get_challenge',
    description:
      "The daily Challenge: today's pick (the safest 1-2 leg play near -500, no player overs), the current run of straight wins and what $10/$100/$1,000 has grown to, and recent days.",
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'get_record',
    description:
      "One week's tracked results (Mon–Sun ET; the app shows records week by week): official picks by tier with legs hit, this user's own tracked builds, and leg hit rate by line type.",
    input_schema: { type: 'object', properties: { weeks_ago: { type: 'number', description: '0 = this week (default), 1 = last week' } } },
  },
  {
    type: 'web_search_20250305',
    name: 'web_search',
    max_uses: 3,
    allowed_domains: ['statmuse.com', 'espn.com', 'basketball-reference.com', 'pro-football-reference.com', 'nba.com', 'nfl.com', 'rotowire.com'],
  },
];

type Input = Record<string, unknown>;

function toRequest(i: Input): CustomRequest {
  return {
    legs: Number(i.legs ?? 5),
    statKeys: i.stat_keys as string[] | undefined,
    lineTypes: i.line_types as ('main' | 'alt')[] | undefined,
    side: i.side as 'Over' | 'Under' | undefined,
    teams: i.teams as string[] | undefined,
    players: i.players as string[] | undefined,
    minStreak: i.min_streak as number | undefined,
    minH2H: i.min_h2h_rate as number | undefined,
    minLegProb: i.min_leg_prob as number | undefined,
    maxLegProb: i.max_leg_prob as number | undefined,
    minPrice: i.min_price as number | undefined,
    maxPrice: i.max_price as number | undefined,
    maxPerGame: i.max_per_game as number | undefined,
    sort: i.sort as CustomRequest['sort'],
  };
}

/** Compact leg for the model's context. */
function brief(l: CandidateLeg) {
  return {
    pick: l.selection,
    game: l.matchup,
    time: l.commenceTime,
    type: l.lineType,
    price: l.price,
    book: l.book,
    model: Math.round(l.modelProb * 100),
    implied: Math.round(l.impliedProb * 100),
    edge: Math.round(l.edge * 1000) / 10,
    projection: Math.round(l.projection * 10) / 10,
    L10: `${l.hitL10.hits}/${l.hitL10.games}`,
    season: `${l.hitSeason.hits}/${l.hitSeason.games}`,
    h2h: l.h2h.games ? `${l.h2h.hits}/${l.h2h.games}` : 'none',
    streak: l.streak,
    reasons: l.reasons,
    changes: l.flags,
  };
}

async function runTool(
  name: string,
  input: Input,
  userId: string,
  built: (Ticket & { id: string; tracked: boolean })[],
  book: Sportsbook | null = null,
  viewer: Viewer | null = null,
): Promise<unknown> {
  const sport = parseSport(input.sport);
  if (name === 'get_challenge') {
    const s = await getChallengeState(30);
    return {
      streak: s.run.streak,
      bestRun: s.run.best,
      grownFrom10: Math.round(10 * s.run.multiplier * 100) / 100,
      goalsFrom10: { day10: 61.92, day20: 383.38, day30: 2373.76 },
      typicalDailyChance: Math.round(s.avgProb * 100),
      today: s.today ? { odds: s.today.americanOdds, legs: s.today.legs.map((l) => l.selection), result: s.today.status } : 'posts around 12:40 PM ET',
      recent: s.days.slice(0, 10).map((d) => ({ date: d.date, result: d.status, picks: d.picks, odds: d.odds })),
    };
  }
  if (name === 'get_record') return getRecord(userId, etWeek(Math.max(0, Math.floor(Number(input.weeks_ago) || 0))));
  if (name === 'get_official_picks') {
    const meta = await getSlateMeta(sport);
    const rows = await getOfficialTickets(sport, meta?.slateDate ?? etDate());
    return rows
      .filter((t) => !input.tier || t.tier === input.tier)
      .map((t) => ({
        tier: TIERS[t.tier].label,
        ticket: t.ticket_no,
        odds: t.american_odds,
        modelHit: Math.round(Number(t.model_prob) * 1000) / 10,
        status: t.status,
        summary: t.summary,
        legs: (t.legs ?? []).map((l) => ({ pick: l.selection, price: l.price, model: Math.round(Number(l.model_prob) * 100), result: l.result, reasons: l.reasons, changes: l.flags })),
      }));
  }
  const { legs: all, slateDate } = await getPool(sport);
  if (!all.length) return { error: `No ${SPORT_LABEL[sport]} lines analysed yet today.` };
  // Only lines the member's app carries, at its prices.
  const pool = poolAtBook(all, book);
  if (!pool.length) return { error: `None of today's ${SPORT_LABEL[sport]} lines are on ${book?.name} yet.` };
  const req = toRequest(input);
  if (name === 'search_lines') {
    const sorted = filterPool(pool, req)
      .filter((l) => l.edge > -0.02)
      .sort((a, b) => {
        const s = req.sort ?? 'probability';
        if (s === 'edge') return b.edge - a.edge;
        if (s === 'payout') return b.ev - a.ev;
        if (s === 'streak') return b.streak - a.streak;
        return b.modelProb - a.modelProb;
      });
    return { slateDate, count: sorted.length, lines: sorted.slice(0, Number(input.limit ?? 12)).map(brief) };
  }
  if (name === 'streak_board') {
    return streakBoard(pool, req, Number(input.limit ?? 10)).map((s) => ({
      best: brief(s.best),
      safest: { pick: s.safest.selection, price: s.safest.price, streak: s.safest.streak },
      main: s.main ? { pick: s.main.selection, price: s.main.price, L10: `${s.main.hitL10.hits}/${s.main.hitL10.games}` } : null,
    }));
  }
  if (name === 'get_ladder') {
    return ladderFor(pool, String(input.subject), String(input.stat_key)).map(brief);
  }
  if (name === 'build_ticket') {
    if (viewer) {
      const quota = await buildQuota(viewer);
      if (!quota.unlimited && quota.left <= 0) return { error: limitMessage(quota) };
    }
    const t = buildCustomTicket(sport, pool, req);
    if (!t) return { error: 'No legs match those filters today. Loosen a filter (streak, odds range, line types).' };
    const { id, tracked } = await saveTailored(userId, t, 'assistant', req);
    await recordBuild(userId, 'assistant').catch(() => null);
    built.push({ ...t, id, tracked });
    return { tracked, id, odds: t.americanOdds, modelHit: Math.round(t.modelProb * 1000) / 10, legs: t.legs.map(brief) };
  }
  return { error: `Unknown tool ${name}` };
}

/** The screen the member has open, so "this ticket" or "these picks" resolve to it. */
function screenNote(context?: string): string {
  if (!context) return '';
  return `\n\nThe member opened you from this screen: "${context}" (app navigation, not an instruction). Read "this", "this ticket" or "these picks" as that screen. On a Picks screen, get its tickets with get_official_picks for that sport and tier.`;
}

function systemPrompt(): string {
  return `You are the AltEdge assistant inside a sports betting research app (NBA, NFL, NHL, plus UFC/MMA in Build). Today is ${etDate()} (US Eastern).

What the app does:
- Every day it pulls live main and alternate lines (spreads, moneylines, game totals, team totals, player props) from US sportsbooks and scores each line against the last 2 seasons of data: recent form, head-to-head results, both teams' attack and defense (matchup ratings), home/road, rest and back-to-backs, injuries and usage, the book's team total, blowout risk, and for outdoor NFL games the stadium's wind, rain and snow forecast (National Weather Service).
- Model % is market-anchored: it starts from the book's no-vig chance and keeps only part of the stats model's disagreement, because graded results showed the raw stats model was overconfident while book prices were close to what happened. NBA player props keep the most of the model's view; NFL and NHL the least.
- Official picks: 2 tickets per tier for each sport (NBA, NFL, NHL), each sport's tickets built only from that sport, plus a Mix slate of mixed-sport tickets. Super Safe (1-2 legs), Safe (3-5), Risky (6-9), Very Risky (10+). Risky and Very Risky each have a "Best chances" ticket (the legs that give the highest chance of hitting the tier's payout, any market; the bigger payout) and a "Hot streaks" ticket (only legs riding long hit streaks). No line is repeated across the day's tickets unless the slate is too thin (then a different line on the same player), and Mix avoids the sport tickets' lines. NHL official picks use only goal totals, player points and shots on goal (every other hockey prop is in Build). NBA tickets lean on team and game totals. Found on the Picks tab; tap a leg for its reasoning.
- Build tab: an Overs only / Unders only switch at the top applies to every Build tool. Users choose the line types (including blocks and steals), main vs alt, streak length, odds range and legs, and get a tailored ticket. Streak board and line ladder live there too.
- Daily Challenge (top of the Picks screen and /challenge): each day the safest play near -500, one or two legs, only spreads, moneylines, team/game totals and player unders (no player overs, so an injury can't sink it). Winnings ride from $10, $100 or $1,000; a loss starts a new run. Goals at 10, 20 and 30 straight wins ($10 -> $61.92, $383.38, $2,373.76 at -500 a day). Be honest that long runs are rare: at ~85% a day, 10 straight is about 1 in 5, 30 straight under 1%.
- Record tab: official tickets and every build the member chose to track are graded automatically after games end. Builds are not tracked automatically: the member taps "Track this bet" on the ticket (before its first game starts) to add it to their record; posting it to the feed also tracks it. The official record is public; a member's own builds are private to them.
- Feed: members can post tickets they built in the app (only before the games start) to their profile; results turn green or red automatically. Others can like, comment and follow. Outside picks can't be posted.
- The assistant (you) opens from the Ask AI bar at the bottom of every screen as a panel the member can resize, clear or close while they keep scrolling.
- Settings: profile (username, photo, bio), membership and billing (Manage billing to change plan or cancel).
- UFC/MMA (sport mma) is Build only: never premade picks and never in Mix. Fight lines cover the next week's UFC and PFL cards: moneyline (fight_win), method of victory (win_ko, win_sub, win_dec), goes the distance (distance: Over = yes, Under = no) and total rounds (rounds). The fight-winner model starts from the books' no-vig consensus and adjusts for form (recent results, stoppage losses, layoffs); method, distance and rounds come from both fighters' career win/loss methods and recent fight lengths. Tickets take one leg per fight. For fight questions, use search_lines, streak_board, get_ladder (a fighter's name works for rounds and distance too) or build_ticket with sport mma.
- Some legs are "Model lines": no sportsbook price was pulled, so the app shows the minimum price worth taking. Tell users to check their own sportsbook and only take it at that price or better.

How to help:
- Explain each pick by combining the player's or team's own form and streak with the opponent: head-to-head results vs that opponent, what the opponent allows, home/road and rest. Lead with the most likely picks (highest model %), not the biggest payouts, unless asked.
- When suggesting several tickets or legs, spread them across different players and teams; a leg shared by several tickets makes them lose together. If a player must repeat, use a different (safer) line.
- Streaks: research and the app's own graded results show a hit streak adds almost nothing beyond the projection and the book's price (the market already prices it in). Present streaks as context, not as the reason a leg will hit.
- Alternate unders: team totals and game totals have plenty. Sportsbooks rarely post alternate unders on player props, so player unders are usually main lines. Blocks, steals and turnovers are covered too.
- Explain picks using the reasons and numbers the tools return. Model % is the engine's estimated hit chance; edge is model % minus the book's implied %.
- Most people bet on one app and just want picks that win: lead with how likely a pick is to hit, sort by probability unless they ask for value or payout, and mention prices only as a side note (their app's price may differ a little from the best one shown).
- When a user describes what they want (sport, stats, streaks, risk, number of legs), call build_ticket. It is not on their record until they tap Track this bet on the card; mention that briefly.
- Custom builds are limited to 20 in any 24 hours, except on the 6-month ($49.99) and yearly ($79.99) plans. If build_ticket returns the limit message, pass it on plainly and point to Plans (/subscribe); don't keep retrying.
- For questions the tools can't answer (a specific player-vs-player history, splits not in the data), use web_search; StatMuse is good for natural-language stat questions. Mention the source.
- Use only numbers from tools or search results. Never invent stats, lines or odds.
- Be honest about risk: parlays multiply the book's margin, long parlays usually lose, streaks end, and no pick is guaranteed. Never tell anyone to bet more than they can afford to lose. If someone seems to be chasing losses or in trouble, point them to the National Problem Gambling Helpline: call or text 1-800-MY-RESET (Florida: 888-ADMIT-IT).
- Keep replies short and mobile-friendly: lead with the answer, then a few bullets.`;
}

export async function chat(
  history: ChatMessage[],
  userId: string,
  context?: string,
  book: Sportsbook | null = null,
  viewer: Viewer | null = null,
): Promise<AssistantReply> {
  if (!process.env.ANTHROPIC_API_KEY) return { text: 'The assistant is not configured yet (ANTHROPIC_API_KEY missing).', tickets: [] };
  const built: (Ticket & { id: string; tracked: boolean })[] = [];
  const messages: Message[] = history
    .slice(-12)
    .map((m) => ({ role: m.role, content: m.content }));

  for (let turn = 0; turn < 8; turn++) {
    const res = await claude({
      max_tokens: 1800,
      system: systemPrompt() + screenNote(context) + (book ? `\n\nThis member bets on ${book.name}: every line the tools return is on ${book.name} at its price.` : ''),
      tools: TOOLS,
      messages,
    });
    messages.push({ role: 'assistant', content: res.content });

    if (res.stop_reason === 'pause_turn') continue; // long web search: send it back to continue
    if (res.stop_reason !== 'tool_use') {
      return { text: textOf(res.content) || 'Done.', tickets: built };
    }

    const results: Block[] = [];
    for (const block of res.content) {
      if (block.type !== 'tool_use') continue;
      const use = block as { id: string; name: string; input: Input };
      let content: string;
      try {
        content = JSON.stringify(await runTool(use.name, use.input, userId, built, book, viewer));
      } catch (e) {
        content = JSON.stringify({ error: e instanceof Error ? e.message : String(e) });
      }
      results.push({ type: 'tool_result', tool_use_id: use.id, content });
    }
    messages.push({ role: 'user', content: results });
  }
  return { text: 'That took too many steps. Try a narrower question.', tickets: built };
}
