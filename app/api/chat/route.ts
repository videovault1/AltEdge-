import { NextResponse } from 'next/server';
import { bookByKey } from '@/lib/books';
import { apiViewer } from '@/lib/auth';
import { chat, type ChatMessage } from '@/lib/ai/assistant';
import { ticketFromEngine } from '@/lib/view';

export const maxDuration = 120;
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const viewer = await apiViewer();
  if (!viewer) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { messages?: ChatMessage[]; context?: unknown };
  const messages = (body.messages ?? [])
    .filter((m) => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .map((m) => ({ role: m.role, content: m.content.slice(0, 4000) }));
  if (!messages.length || messages[messages.length - 1].role !== 'user') {
    return NextResponse.json({ error: 'Send a message' }, { status: 400 });
  }
  try {
    const context = typeof body.context === 'string' ? body.context.replace(/\s+/g, ' ').replace(/"/g, "'").slice(0, 160) : undefined;
    const reply = await chat(messages, viewer.userId, context, bookByKey(viewer.profile.sportsbook), viewer);
    return NextResponse.json({ text: reply.text, tickets: reply.tickets.map((t) => ticketFromEngine(t, t.id, t.tracked)) });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: 'The assistant hit an error. Try again.' }, { status: 500 });
  }
}
