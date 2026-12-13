/* Dera Shanwari Offline-First PWA & Background Notification Service Worker */
const APP_CACHE_NAME = 'dera-offline-app-v7';
const MEDIA_CACHE_NAME = 'dera-media-cache-v4';

function getScopeUrl(relativePath) {
  try {
    return new URL(relativePath, self.registration.scope).href;
  } catch {
    return relativePath;
  }
}

const PRECACHE_PATHS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './pwa-192x192.png',
  './pwa-512x512.png',
  './apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(APP_CACHE_NAME).then(async (cache) => {
      await Promise.all(
        PRECACHE_PATHS.map(async (rel) => {
          try {
            const url = getScopeUrl(rel);
            const resp = await fetch(url, {cache: 'no-cache'});
            if (resp && (resp.ok || resp.type === 'opaque')) {
              await cache.put(url, resp.clone());
              if (rel === './' || rel === './index.html') {
                await cache.put(getScopeUrl('./'), resp.clone());
                await cache.put(getScopeUrl('./index.html'), resp.clone());
              }
            }
          } catch {
            // Optional assets (like icons) may not be present on all deployments
          }
        }),
      );
    }),
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== APP_CACHE_NAME && k !== MEDIA_CACHE_NAME)
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

function shouldBypassNetworkOnly(urlObj) {
  const host = urlObj.hostname.toLowerCase();
  const path = urlObj.pathname.toLowerCase();
  // Never cache Firebase Auth, Firestore, Identity Toolkit, or OAuth endpoints
  if (
    host.includes('firestore.googleapis.com') ||
    host.includes('identitytoolkit.googleapis.com') ||
    host.includes('securetoken.googleapis.com') ||
    host.includes('firebaseio.com') ||
    host.includes('firebaseapp.com') ||
    host.includes('accounts.google.com') ||
    host.includes('oauth2.googleapis.com') ||
    (host.includes('googleapis.com') && !host.includes('fonts.googleapis.com')) ||
    path.includes('/__/auth/')
  ) {
    return true;
  }
  return false;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let urlObj;
  try {
    urlObj = new URL(req.url);
  } catch {
    return;
  }

  if (urlObj.protocol !== 'http:' && urlObj.protocol !== 'https:') return;
  if (shouldBypassNetworkOnly(urlObj)) return;

  const isSameOrigin = urlObj.origin === self.location.origin;

  // 1. Instant 0ms Cache-First + Background Update for Navigation (HTML App Shell)
  if (req.mode === 'navigate') {
    event.respondWith(
      (async () => {
        const cache = await caches.open(APP_CACHE_NAME);
        const scopeUrl = getScopeUrl('./');
        const indexUrl = getScopeUrl('./index.html');

        const cached =
          (await cache.match(req, {ignoreSearch: true})) ||
          (await cache.match(indexUrl)) ||
          (await cache.match(scopeUrl));

        const networkUpdate = fetch(req)
          .then(async (resp) => {
            if (resp && resp.ok && resp.type === 'basic') {
              await cache.put(scopeUrl, resp.clone());
              await cache.put(indexUrl, resp.clone());
            }
            return resp;
          })
          .catch(() => null);

        if (cached) {
          event.waitUntil(networkUpdate);
          return cached;
        }

        const fresh = await networkUpdate;
        if (fresh) return fresh;
        return new Response('Offline — please open once while connected to internet.', {
          status: 503,
          headers: {'Content-Type': 'text/plain; charset=utf-8'},
        });
      })(),
    );
    return;
  }

  // 2. Cache-First for same-origin static files (manifest, icons, bundled JS/CSS)
  if (isSameOrigin && !urlObj.pathname.endsWith('sw-notifications.js')) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(APP_CACHE_NAME);
        const cached = await cache.match(req);
        const netPromise = fetch(req)
          .then(async (resp) => {
            if (resp && resp.ok) {
              await cache.put(req, resp.clone());
            }
            return resp;
          })
          .catch(() => null);

        if (cached) {
          event.waitUntil(netPromise);
          return cached;
        }
        const fresh = await netPromise;
        return fresh || new Response('', {status: 504});
      })(),
    );
    return;
  }

  // 3. Cache-First for Dish Images & Google Fonts (so menu photos & fonts load offline)
  const isCacheableMedia =
    req.destination === 'image' ||
    req.destination === 'font' ||
    req.destination === 'style' ||
    urlObj.hostname.includes('fonts.googleapis.com') ||
    urlObj.hostname.includes('fonts.gstatic.com') ||
    urlObj.hostname.includes('botline-media.s3');

  if (isCacheableMedia) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(MEDIA_CACHE_NAME);
        const cached = await cache.match(req);
        if (cached) return cached;
        try {
          const resp = await fetch(req);
          if (resp && (resp.ok || resp.type === 'opaque')) {
            await cache.put(req, resp.clone());
          }
          return resp;
        } catch {
          return new Response('', {status: 504});
        }
      })(),
    );
  }
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || './';

  event.waitUntil(
    self.clients.matchAll({type: 'window', includeUncontrolled: true}).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          client.focus();
          if (event.notification.data && event.notification.data.orderId) {
            client.postMessage({
              type: 'NOTIFICATION_ORDER_CLICK',
              orderId: event.notification.data.orderId,
              mode: event.notification.data.mode || 'admin',
            });
          }
          return;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    }),
  );
});

self.addEventListener('push', (event) => {
  if (!event.data) return;
  let payload = {};
  try {
    payload = event.data.json();
  } catch {
    payload = {title: 'Dera Shanwari Alert', body: event.data.text()};
  }
  const title = payload.title || 'Dera Shanwari New Order';
  const body = payload.body || 'Tap to view order details.';
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: './pwa-192x192.png',
      badge: './pwa-192x192.png',
      tag: payload.tag || 'dera-order-alert',
      renotify: true,
      requireInteraction: true,
      vibrate: [300, 120, 300, 120, 300],
      data: payload.data || {url: './'},
    }),
  );
});
