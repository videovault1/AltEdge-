// Minimal Claude Messages API client (plain fetch, no SDK dependency).

export const MODEL = process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5';

export type Block =
  | { type: 'text'; text: string }
  | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> }
  | { type: 'tool_result'; tool_use_id: string; content: string; is_error?: boolean }
  | { type: string; [k: string]: unknown }; // server tool blocks (web search) are passed back untouched

export interface Message {
  role: 'user' | 'assistant';
  content: string | Block[];
}

export interface ClaudeResponse {
  content: Block[];
  stop_reason: 'end_turn' | 'tool_use' | 'pause_turn' | 'max_tokens' | 'stop_sequence' | 'refusal' | string;
}

export async function claude(body: {
  system?: string;
  messages: Message[];
  tools?: unknown[];
  max_tokens?: number;
}): Promise<ClaudeResponse> {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw new Error('ANTHROPIC_API_KEY is not set');
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key': key,
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json',
    },
    body: JSON.stringify({ model: MODEL, max_tokens: body.max_tokens ?? 1800, ...body }),
    cache: 'no-store',
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Claude API ${res.status}: ${text.slice(0, 300)}`);
  }
  return (await res.json()) as ClaudeResponse;
}

export function textOf(blocks: Block[]): string {
  return blocks
    .map((b) => (b.type === 'text' && typeof (b as { text?: unknown }).text === 'string' ? (b as { text: string }).text : ''))
    .join('')
    .trim();
}
