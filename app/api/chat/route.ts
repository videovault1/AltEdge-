import { NextResponse } from 'next/server';
import { apiViewer } from '@/lib/auth';
import { chat, type ChatMessage } from '@/lib/ai/assistant';
import { ticketFromEngine } from '@/lib/view';

export const maxDuration = 120;
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const viewer = await apiViewer();
  if (!viewer) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { messages?: ChatMessage[] };
  const messages = (body.messages ?? [])
    .filter((m) => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .map((m) => ({ role: m.role, content: m.content.slice(0, 4000) }));
  if (!messages.length || messages[messages.length - 1].role !== 'user') {
    return NextResponse.json({ error: 'Send a message' }, { status: 400 });
  }
  try {
    const reply = await chat(messages, viewer.userId);
    return NextResponse.json({ text: reply.text, tickets: reply.tickets.map((t) => ticketFromEngine(t, t.id)) });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: 'The assistant hit an error. Try again.' }, { status: 500 });
  }
}
