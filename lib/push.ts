// Web push without extra packages: payload-less pushes signed with VAPID (ES256 via Node crypto). The service
// worker wakes on the push and fetches the newest message for the member from /api/push/latest. Server only.
import { createPrivateKey, generateKeyPairSync, sign } from 'node:crypto';

type Jwk = { kty?: string; crv?: string; x?: string; y?: string; d?: string };
import { getState, setState } from './db';
import { supabaseAdmin } from './supabase/server';
import { SUPPORT_EMAIL } from './config';

interface VapidKeys {
  publicKey: string; // base64url, uncompressed P-256 point (65 bytes)
  privateJwk: Jwk;
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64url');
let cached: VapidKeys | null = null;

/** The app's VAPID key pair: made once and kept server-side in app_state (never sent anywhere but the public half). */
export async function vapidKeys(): Promise<VapidKeys> {
  if (cached) return cached;
  const saved = await getState<VapidKeys>('vapid_keys');
  if (saved?.publicKey && saved.privateJwk) return (cached = saved);
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = privateKey.export({ format: 'jwk' }) as Jwk;
  const pub = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x!, 'base64url'), Buffer.from(jwk.y!, 'base64url')]);
  const keys = { publicKey: b64url(pub), privateJwk: jwk };
  await setState('vapid_keys', keys);
  return (cached = keys);
}

function vapidAuth(endpoint: string, keys: VapidKeys): string {
  const aud = new URL(endpoint).origin;
  const header = b64url(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const claims = b64url(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: `mailto:${SUPPORT_EMAIL}` }));
  const key = createPrivateKey({ key: keys.privateJwk, format: 'jwk' } as Parameters<typeof createPrivateKey>[0]);
  const sig = sign('sha256', Buffer.from(`${header}.${claims}`), { key, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${header}.${claims}.${b64url(sig)}, k=${keys.publicKey}`;
}

async function pushTo(sub: { id: string; endpoint: string }, keys: VapidKeys): Promise<boolean> {
  try {
    const res = await fetch(sub.endpoint, {
      method: 'POST',
      headers: { TTL: '43200', Urgency: 'normal', Authorization: vapidAuth(sub.endpoint, keys), 'Content-Length': '0' },
    });
    if (res.status === 404 || res.status === 410) {
      await supabaseAdmin().from('push_subscriptions').delete().eq('id', sub.id);
      return false;
    }
    return res.ok;
  } catch {
    return false;
  }
}

/** Saves the message and wakes the member's devices (or everyone's when userId is omitted). */
export async function notify(msg: { userId?: string; title: string; body: string; url?: string }): Promise<{ sent: number; devices: number }> {
  const sb = supabaseAdmin();
  await sb.from('push_messages').insert({ user_id: msg.userId ?? null, title: msg.title, body: msg.body, url: msg.url ?? '/picks' });
  let q = sb.from('push_subscriptions').select('id, endpoint').limit(5000);
  if (msg.userId) q = q.eq('user_id', msg.userId);
  const { data } = await q;
  const subs = (data ?? []) as { id: string; endpoint: string }[];
  if (!subs.length) return { sent: 0, devices: 0 };
  const keys = await vapidKeys();
  let sent = 0;
  for (let i = 0; i < subs.length; i += 25) {
    const ok = await Promise.all(subs.slice(i, i + 25).map((s) => pushTo(s, keys)));
    sent += ok.filter(Boolean).length;
  }
  return { sent, devices: subs.length };
}

/** The newest message for this member from the last hour (what the service worker shows). */
export async function latestMessage(userId: string): Promise<{ title: string; body: string; url: string } | null> {
  const since = new Date(Date.now() - 3600e3).toISOString();
  const { data } = await supabaseAdmin()
    .from('push_messages')
    .select('title, body, url, user_id')
    .or(`user_id.is.null,user_id.eq.${userId}`)
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  return data ? { title: data.title, body: data.body, url: data.url } : null;
}
