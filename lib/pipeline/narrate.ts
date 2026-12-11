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
