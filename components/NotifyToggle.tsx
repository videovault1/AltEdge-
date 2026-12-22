'use client';
import { useEffect, useState } from 'react';

type State = 'loading' | 'unsupported' | 'ios-install' | 'off' | 'on' | 'blocked';

function keyBytes(b64url: string): Uint8Array {
  const b64 = b64url.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64url.length % 4)) % 4);
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

/** Turn notifications on or off for this device: when today's picks post, and when a bet you track wins. */
export function NotifyToggle() {
  const [state, setState] = useState<State>('loading');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
      const standalone = window.matchMedia('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone;
      if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
        setState(ios && !standalone ? 'ios-install' : 'unsupported');
        return;
      }
      if (Notification.permission === 'denied') return setState('blocked');
      const reg = await navigator.serviceWorker.getRegistration('/');
      const sub = await reg?.pushManager.getSubscription();
      setState(sub ? 'on' : 'off');
    })().catch(() => setState('unsupported'));
  }, []);

  async function turnOn() {
    setBusy(true);
    setErr(null);
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') {
        setState(perm === 'denied' ? 'blocked' : 'off');
        setBusy(false);
        return;
      }
      const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
      await navigator.serviceWorker.ready;
      const { publicKey } = await (await fetch('/api/push/key')).json();
      const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) as BufferSource }));
      const res = await fetch('/api/push/subscribe', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ endpoint: sub.endpoint }) });
      if (!res.ok) throw new Error();
      setState('on');
    } catch {
      setErr("Couldn't turn them on. Try again.");
    }
    setBusy(false);
  }

  async function turnOff() {
    setBusy(true);
    try {
      const reg = await navigator.serviceWorker.getRegistration('/');
      const sub = await reg?.pushManager.getSubscription();
      if (sub) {
        await fetch('/api/push/subscribe', { method: 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ endpoint: sub.endpoint }) });
        await sub.unsubscribe();
      }
      setState('off');
    } catch {}
    setBusy(false);
  }

  return (
    <div className="stack tight">
      <div className="row between">
        <strong>Notifications</strong>
        {state === 'on' ? (
          <button type="button" className="btn small" disabled={busy} onClick={turnOff}>
            Turn off
          </button>
        ) : state === 'off' ? (
          <button type="button" className="btn small primary" disabled={busy} onClick={turnOn}>
            {busy ? 'Turning on…' : 'Turn on'}
          </button>
        ) : null}
      </div>
      <span className="muted small">
        {state === 'on'
          ? "On for this device: you'll hear when today's picks post and when a bet you track wins."
          : state === 'ios-install'
            ? 'On iPhone, add AltEdge to your Home Screen first (Share, then Add to Home Screen), open it from there, and turn them on here.'
            : state === 'blocked'
              ? 'Notifications are blocked for AltEdge in your browser or phone settings. Allow them there, then come back.'
              : state === 'unsupported'
                ? "This browser can't show notifications."
                : "Get a heads-up when today's picks post and when a bet you track wins."}
      </span>
      {err && <span className="notice small">{err}</span>}
    </div>
  );
}
