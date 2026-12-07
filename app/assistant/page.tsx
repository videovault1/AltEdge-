import { redirect } from 'next/navigation';

/** The assistant lives in the Ask AI dock on every screen now; old links open it on Picks. */
export default function AssistantPage() {
  redirect('/picks?ai=1');
}
