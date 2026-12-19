// Halune service worker.
// It sends requests to the network. Its presence lets phones install Halune as an app.
// It also shows phone push notifications when Halune is closed.
// The live chat data (/api, /socket.io, /uploads) always goes straight to the server.

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/socket.io') || url.pathname.startsWith('/uploads/')) {
    return;
  }
  event.respondWith(fetch(req));
});

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : '' };
  }
  const title = typeof data.title === 'string' && data.title ? data.title : 'Halune';
  const options = {
    body: typeof data.body === 'string' ? data.body : '',
    icon: typeof data.icon === 'string' ? data.icon : '/logo-192.png',
    badge: typeof data.badge === 'string' ? data.badge : '/logo-64.png',
    tag: typeof data.tag === 'string' ? data.tag : undefined,
    renotify: !!data.tag,
    data: {
      url: typeof data.url === 'string' && data.url.startsWith('/') ? data.url : '/app',
      channelId: data.channelId || null,
      serverId: data.serverId || null,
      dmId: data.dmId || null,
    },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const targetUrl = new URL(data.url || '/app', self.location.origin).href;
  event.waitUntil(
    (async () => {
      const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of all) {
        try {
          if (new URL(client.url).origin !== self.location.origin) continue;
        } catch {
          continue;
        }
        try {
          await client.focus();
        } catch {
          // Focus can fail on some browsers.
        }
        // If the URL has a channel or DM, let the open app switch to it.
        const params = new URL(data.url || '/app', self.location.origin).searchParams;
        const payload = {
          channelId: params.get('channel') ? Number(params.get('channel')) : data.channelId,
          serverId: params.get('server') ? Number(params.get('server')) : data.serverId,
          dmId: params.get('dm') ? Number(params.get('dm')) : data.dmId,
        };
        try {
          client.postMessage({ type: 'halune-open', payload });
        } catch {
          // Ignore.
        }
        return;
      }
      await self.clients.openWindow(targetUrl);
    })(),
  );
});
