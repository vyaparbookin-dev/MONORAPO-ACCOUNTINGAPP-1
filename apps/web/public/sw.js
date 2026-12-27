const CACHE_NAME = 'vyaparbook-offline-__VB_BUILD_VERSION__';

// Precache shell, offline routes, static icons, and ALL build JS/CSS chunks injected at Vite closeBundle()
const __VB_BUILD_CHUNKS__ = /*__VB_PRECACHE_LIST__*/[];
const PRECACHE_ASSETS = Array.from(new Set([
  '/',
  '/index.html',
  '/mobile-app',
  '/manifest.json',
  '/favicon.ico',
  '/pwa-192x192.png',
  '/pwa-512x512.png',
  '/icon.svg',
  ...__VB_BUILD_CHUNKS__
]));

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await Promise.allSettled(
        PRECACHE_ASSETS.map((assetUrl) =>
          cache.add(new Request(assetUrl, { cache: 'reload' })).catch((err) => {
            console.warn('[SW] Precache optional note:', assetUrl, err?.message || err);
          })
        )
      );
    })
  );
  // Only skipWaiting immediately on very first install; never force-reload an active user mid-session
  if (!self.registration || !self.registration.active) {
    self.skipWaiting();
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((names) =>
      Promise.all(
        names.map((name) => {
          if (name !== CACHE_NAME) {
            console.log('[SW] Deleting stale cache:', name);
            return caches.delete(name);
          }
        })
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
  if (event.data && event.data.type === 'CLEAR_CACHE') {
    caches.keys().then((names) => Promise.all(names.map((name) => caches.delete(name))));
  }
});

const syntheticOfflineFallback = (req, url) => {
  if (req.destination === 'image' || url.pathname.endsWith('.png') || url.pathname.endsWith('.jpg') || url.pathname.endsWith('.ico') || url.pathname.endsWith('.svg')) {
    return new Response(
      '<svg xmlns="http://www.w3.org/2000/svg" width="192" height="192" viewBox="0 0 192 192"><rect width="192" height="192" fill="#4338CA"/><text x="96" y="106" font-family="sans-serif" font-size="28" font-weight="bold" fill="#fff" text-anchor="middle">VB</text></svg>',
      { headers: { 'Content-Type': 'image/svg+xml' } }
    );
  }
  if (req.destination === 'style' || url.pathname.endsWith('.css')) {
    return new Response('/* offline fallback css unavailable */', {
      status: 503,
      statusText: 'Service Unavailable',
      headers: { 'Content-Type': 'text/css' }
    });
  }
  if (req.destination === 'script' || /\.(m?js)(\?|$)/i.test(url.pathname)) {
    // Return 503 (never 200 return null) so safeLazy & chunk recovery handlers detect failure cleanly
    return new Response('console.warn("VyaparBook [Offline]: Script chunk unavailable:", ' + JSON.stringify(url.pathname) + ');', {
      status: 503,
      statusText: 'Service Unavailable',
      headers: { 'Content-Type': 'application/javascript' }
    });
  }
  return new Response('Asset Unavailable Offline', {
    status: 503,
    statusText: 'Service Unavailable'
  });
};

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // Skip cross-origin requests (e.g. Render backend API, Google OAuth, Cloudinary)
  // so Axios receives true network errors offline instead of synthetic JSON payloads!
  if (!url.protocol.startsWith('http') || url.origin !== self.location.origin) return;

  // Never intercept service worker or live version manifest so updates always pass directly to network
  if (url.pathname === '/sw.js' || url.pathname === '/app-version.json') return;

  // Same-origin /api/* should never return fake 200 offline JSON
  if (url.pathname.startsWith('/api/')) return;

  // 2. Navigation / HTML / Manifest Requests:
  // ALWAYS Network-First bypassing HTTP cache so a page refresh ALWAYS gets the newest deployment!
  const isDocumentRequest =
    req.mode === 'navigate' ||
    url.pathname === '/' ||
    url.pathname.endsWith('.html') ||
    url.pathname === '/manifest.json';

  if (isDocumentRequest) {
    event.respondWith(
      fetch(new Request(req.url, { cache: 'no-store' }))
        .then(async (networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            const clone1 = networkResponse.clone();
            const clone2 = clone1.clone();
            caches.open(CACHE_NAME).then((cache) => {
              cache.put(req, clone1).catch(() => {});
              if (req.mode === 'navigate') {
                cache.put('/index.html', clone2).catch(() => {});
              }
            }).catch(() => {});
            return networkResponse;
          }
          // If server/edge returns error status, serve cached shell instead
          if (networkResponse && networkResponse.status >= 400) {
            const cachedShell = (await caches.match(req)) || (await caches.match('/mobile-app')) || (await caches.match('/index.html')) || (await caches.match('/'));
            if (cachedShell) return cachedShell;
          }
          return networkResponse;
        })
        .catch(async () => {
          const cached = (await caches.match(req)) || (await caches.match('/mobile-app')) || (await caches.match('/index.html')) || (await caches.match('/'));
          if (cached) return cached;
          return new Response(
            '<!DOCTYPE html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>VyaparBook Offline</title></head><body style="font-family:sans-serif;padding:24px;text-align:center;background:#0F172A;color:#fff;"><h2>VyaparBook Offline</h2><p>कृपया इंटरनेट कनेक्ट करके ऐप को एक बार रिफ्रेश करें।</p><button onclick="location.reload()" style="padding:10px 20px;border-radius:10px;background:#4338CA;color:#fff;border:none;cursor:pointer;font-weight:bold;">पुनः प्रयास करें (Retry)</button></body></html>',
            { headers: { 'Content-Type': 'text/html; charset=utf-8' } }
          );
        })
    );
    return;
  }

  // 3. Content-Hashed Vite Assets (`/assets/...`): Cache-First with strict MIME check (prevents Vercel HTML rewrite poisoning!)
  const isHashedAsset = url.origin === self.location.origin && url.pathname.startsWith('/assets/');
  const isScriptOrStyle = /\.(m?js|css)(\?|$)/i.test(url.pathname);
  if (isHashedAsset) {
    event.respondWith(
      (async () => {
        const cached = await caches.match(req);
        if (cached) {
          const cachedType = (cached.headers.get('content-type') || '').toLowerCase();
          if (!(isScriptOrStyle && cachedType.includes('text/html'))) {
            return cached;
          }
          caches.open(CACHE_NAME).then((c) => c.delete(req)).catch(() => {});
        }
        try {
          const networkResponse = await fetch(req);
          const netType = (networkResponse?.headers?.get('content-type') || '').toLowerCase();
          if (isScriptOrStyle && netType.includes('text/html')) {
            return new Response('Chunk superseded by new deploy', { status: 503, statusText: 'Chunk Outdated' });
          }
          if (networkResponse && networkResponse.status === 200 && networkResponse.type !== 'opaque') {
            const clone = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, clone)).catch(() => {});
          }
          return networkResponse;
        } catch (err) {
          return syntheticOfflineFallback(req, url);
        }
      })()
    );
    return;
  }

  // 4. Other static files: Network-First with cache fallback so updates appear right away
  event.respondWith(
    (async () => {
      try {
        const networkResponse = await fetch(req);
        const netType = (networkResponse?.headers?.get('content-type') || '').toLowerCase();
        if (isScriptOrStyle && netType.includes('text/html')) {
          return new Response('Script unavailable', { status: 503, statusText: 'Chunk Outdated' });
        }
        if (networkResponse && networkResponse.status === 200 && networkResponse.type !== 'opaque') {
          const clone = networkResponse.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, clone)).catch(() => {});
        }
        return networkResponse;
      } catch (err) {
        const cached = await caches.match(req);
        if (cached) {
          const cachedType = (cached.headers.get('content-type') || '').toLowerCase();
          if (!(isScriptOrStyle && cachedType.includes('text/html'))) {
            return cached;
          }
        }
        return syntheticOfflineFallback(req, url);
      }
    })()
  );
});
