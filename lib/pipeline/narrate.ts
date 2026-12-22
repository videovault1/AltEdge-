// Optional: Claude writes a short plain-English summary for each official ticket.
import type { Ticket } from '../engine/types';
import { TIERS } from '../engine/tiers';
import { claude, textOf } from '../ai/claude';

export async function narrateTickets(tickets: Ticket[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!process.env.ANTHROPIC_API_KEY || !tickets.length) return out;
  const payload = tickets.map((t) => ({
    id: `${t.tier}-${t.ticketNo}`,
    tier: TIERS[t.tier].label,
    style: t.style === 'best' ? 'Best chances: the legs most likely to reach this payout' : t.style === 'streak' ? 'Hot streaks: legs riding long hit streaks' : undefined,
    odds: t.americanOdds,
    modelHitChance: Math.round(t.modelProb * 1000) / 10,
    legs: t.legs.map((l) => ({
      pick: l.selection,
      price: l.price,
      modelPct: Math.round(l.modelProb * 100),
      reasons: l.reasons.slice(0, 5),
      changes: l.flags,
    })),
  }));
  const msg = await claude({
    max_tokens: 3000,
    system:
      'You summarize sports betting tickets built by a statistical model. For each ticket write 2-3 plain sentences: ' +
      'the common thread (matchup, form, team totals, injuries, weather; streaks only as context, since the market already prices them) and the main risk. ' +
      'Use only the data given. Never promise wins. Reply with only a JSON object mapping each ticket id to its summary string.',
    messages: [{ role: 'user', content: JSON.stringify(payload) }],
  });
  const text = textOf(msg.content);
  const json = text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1);
  try {
    const obj = JSON.parse(json) as Record<string, string>;
    for (const [k, v] of Object.entries(obj)) if (typeof v === 'string') out.set(k, v);
  } catch {
    console.warn('narrate: could not parse summaries');
  }
  return out;
}

/** A friendly 2-4 sentence "why this one" for a ladder's daily pick (undefined when the AI isn't set up or fails). */
export async function narrateLadderPick(t: Ticket, ladderName: string, longshot = false): Promise<string | undefined> {
  if (!process.env.ANTHROPIC_API_KEY) return undefined;
  const payload = {
    ladder: ladderName,
    odds: t.americanOdds,
    hitChancePct: Math.round(t.modelProb * 1000) / 10,
    legs: t.legs.map((l) => ({ pick: l.selection, price: l.price, hitChancePct: Math.round(l.modelProb * 100), reasons: l.reasons.slice(0, 7), notes: l.flags })),
  };
  try {
    const msg = await claude({
      max_tokens: 500,
      system: longshot
        ? 'You explain one long-shot parlay to a casual bettor in plain, friendly words. Write 3-5 short sentences: say honestly it is a long shot ' +
          '(give the odds of it all hitting as "about 1 in N" from hitChancePct), then why each leg has a real chance (what we expect against the line, ' +
          'how often it has hit lately, the matchup), leading with the game totals. Talk like a knowledgeable friend. No jargon (no "EV", "edge", "de-vig", ' +
          '"model", "variance"). Use only the data given and its numbers. Never promise a win. Reply with just the text.'
        : 'You explain one daily sports pick to a casual bettor in plain, friendly words. Write 2-4 short sentences: why the numbers favor it ' +
        '(what we expect against the line and how much room that leaves, how often it has hit lately, the matchup), then the main thing that could go wrong. ' +
        'Talk like a knowledgeable friend. No jargon (no "EV", "edge", "de-vig", "model", "variance", "sigma"). Use only the data given and its numbers. ' +
        'Never promise a win. Reply with just the text.',
      messages: [{ role: 'user', content: JSON.stringify(payload) }],
    });
    const text = textOf(msg.content).trim();
    return text && text.length < 900 ? text : undefined;
  } catch {
    return undefined;
  }
}
