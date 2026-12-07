// Small fetch helpers: JSON with timeout, one retry, optional Next.js caching, and a concurrency limiter.

type NextInit = RequestInit & { next?: { revalidate?: number | false } };

export class HttpError extends Error {
  constructor(
    public status: number,
    public url: string,
    body: string,
  ) {
    super(`HTTP ${status} for ${url.replace(/apiKey=[^&]+/, 'apiKey=***')}: ${body.slice(0, 200)}`);
  }
}

export async function getJson<T>(
  url: string,
  opts: { revalidate?: number; headers?: Record<string, string>; timeoutMs?: number; onResponse?: (r: Response) => void } = {},
): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const init: NextInit = {
        headers: { accept: 'application/json', ...opts.headers },
        signal: AbortSignal.timeout(opts.timeoutMs ?? 20000),
      };
      if (opts.revalidate !== undefined) init.next = { revalidate: opts.revalidate };
      else init.cache = 'no-store';
      const res = await fetch(url, init);
      opts.onResponse?.(res);
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        // Client errors will not fix themselves on retry.
        if (res.status >= 400 && res.status < 500 && res.status !== 429) throw new HttpError(res.status, url, body);
        lastErr = new HttpError(res.status, url, body);
      } else {
        return (await res.json()) as T;
      }
    } catch (e) {
      if (e instanceof HttpError && e.status < 500 && e.status !== 429) throw e;
      lastErr = e;
    }
    await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

/** Runs `fn` over `items` with at most `limit` in flight. Failed items resolve to undefined. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, i: number) => Promise<R>): Promise<(R | undefined)[]> {
  const out: (R | undefined)[] = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      try {
        out[i] = await fn(items[i], i);
      } catch (e) {
        console.warn('mapLimit item failed:', e instanceof Error ? e.message : e);
        out[i] = undefined;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/**
 * Short-lived per-process memo so one run never fetches the same URL twice.
 * Entries expire so a warm serverless instance never serves yesterday's data.
 */
export function memoize<A extends unknown[], R>(fn: (...args: A) => Promise<R>, ttlMs = 10 * 60 * 1000): (...args: A) => Promise<R> {
  const cache = new Map<string, { at: number; p: Promise<R> }>();
  return (...args: A) => {
    const key = JSON.stringify(args);
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < ttlMs) return hit.p;
    const p = fn(...args);
    cache.set(key, { at: Date.now(), p });
    p.catch(() => cache.delete(key));
    return p;
  };
}
