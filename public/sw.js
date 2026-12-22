// AltEdge service worker: shows push notifications. Pushes carry no data; the newest message is fetched here.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('push', (e) => {
  e.waitUntil(
    (async () => {
      let m = { title: 'AltEdge', body: "There's something new on AltEdge.", url: '/picks' };
      try {
        const r = await fetch('/api/push/latest', { credentials: 'include', cache: 'no-store' });
        if (r.ok) {
          const d = await r.json();
          if (d && d.title) m = d;
        }
      } catch (err) {}
      await self.registration.showNotification(m.title, { body: m.body, icon: '/icon.png', badge: '/icon.png', data: { url: m.url } });
    })(),
  );
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || '/picks';
  e.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const w of wins) {
        if ('focus' in w) {
          await w.focus();
          if ('navigate' in w) await w.navigate(url);
          return;
        }
      }
      await self.clients.openWindow(url);
    })(),
  );
});
