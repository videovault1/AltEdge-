'use client';
import { useEffect, useState } from 'react';
import { trackable, type LiveGame } from '@/lib/liveview';
import type { LegView } from '@/lib/view';

export { liveFor, type LiveGame, type LiveLeg } from '@/lib/liveview';

const POLL_MS = 30_000;

// One shared poller for every ticket on the screen.
const wanted = new Map<string, number>(); // "sport:eventId" → number of tickets watching it
const games = new Map<string, LiveGame>();
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;
let inFlight = false;

async function poll() {
  if (inFlight || (typeof document !== 'undefined' && document.visibilityState === 'hidden')) return;
  const bySport = new Map<string, string[]>();
  for (const key of wanted.keys()) {
    if (games.get(key)?.state === 'post') continue; // finished: nothing more to fetch
    const [sport, id] = key.split(':');
    bySport.set(sport, [...(bySport.get(sport) ?? []), id]);
  }
  if (!bySport.size) return;
  inFlight = true;
  try {
    await Promise.all(
      [...bySport].map(async ([sport, ids]) => {
        const res = await fetch(`/api/live?sport=${sport}&events=${ids.join(',')}`);
        if (!res.ok) return;
        const data = (await res.json()) as { games?: Record<string, LiveGame> };
        for (const [id, g] of Object.entries(data.games ?? {})) games.set(`${sport}:${id}`, g);
      }),
    );
  } catch {
    /* try again next tick */
  }
  inFlight = false;
  listeners.forEach((l) => l());
}

function ensureTimer() {
  if (!timer && wanted.size) {
    timer = setInterval(poll, POLL_MS);
    document.addEventListener('visibilitychange', poll);
  }
  if (timer && !wanted.size) {
    clearInterval(timer);
    document.removeEventListener('visibilitychange', poll);
    timer = null;
  }
}

/** Live games for these legs, refreshed every 30 seconds while the screen is open. */
export function useLiveGames(legs: LegView[]): Map<string, LiveGame> {
  const [, setTick] = useState(0);
  const keys = [...new Set(legs.filter((l) => trackable(l)).map((l) => `${l.track!.sport}:${l.track!.eventId}`))].sort().join('|');
  useEffect(() => {
    if (!keys) return;
    const list = keys.split('|');
    const fresh = list.some((k) => !games.has(k));
    for (const k of list) wanted.set(k, (wanted.get(k) ?? 0) + 1);
    const onChange = () => setTick((t) => t + 1);
    listeners.add(onChange);
    ensureTimer();
    if (fresh) void poll();
    return () => {
      listeners.delete(onChange);
      for (const k of list) {
        const n = (wanted.get(k) ?? 1) - 1;
        if (n <= 0) wanted.delete(k);
        else wanted.set(k, n);
      }
      ensureTimer();
    };
  }, [keys]);
  return games;
}

