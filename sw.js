/**
 * ============================================================
 * Service Worker (sw.js)
 * Caches app shell, Fabric.js, quotes API, and @imgly AI model/WASM files
 * so repeat visits load instantly and phones never re-download the ~30MB model.
 * ============================================================
 */
const APP_CACHE = 'sticker-app-v4';
const MODEL_CACHE = 'sticker-ai-models-v1';

const APP_SHELL = [
  '/',
  '/index.html',
  '/css/style.css',
  '/js/config.js',
  '/js/user.js',
  '/js/bg-worker.js',
  'https://cdnjs.cloudflare.com/ajax/libs/fabric.js/5.3.1/fabric.min.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(APP_CACHE).then((cache) => cache.addAll(APP_SHELL).catch(() => {}))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k !== APP_CACHE && k !== MODEL_CACHE)
          .map((k) => caches.delete(k))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = req.url;

  // 1. Cache-First for @imgly AI model weights, WASM, and ONNX files
  if (
    url.includes('staticimgly.com') ||
    url.includes('esm.sh/@imgly') ||
    url.endsWith('.onnx') ||
    url.endsWith('.wasm')
  ) {
    event.respondWith(
      caches.open(MODEL_CACHE).then(async (cache) => {
        const cached = await cache.match(req);
        if (cached) return cached;
        const fresh = await fetch(req);
        if (fresh.ok) cache.put(req, fresh.clone());
        return fresh;
      })
    );
    return;
  }

  // 2. Network-First (with cache fallback) for Supabase quotes/settings GETs
  if (url.includes('supabase.co/rest/v1/quotes') || url.includes('supabase.co/rest/v1/settings')) {
    event.respondWith(
      caches.open(APP_CACHE).then(async (cache) => {
        try {
          const fresh = await fetch(req);
          if (fresh.ok) cache.put(req, fresh.clone());
          return fresh;
        } catch (_) {
          const cached = await cache.match(req);
          return cached || new Response('[]', { headers: { 'Content-Type': 'application/json' } });
        }
      })
    );
    return;
  }

  // 3. Never cache config.js so credential updates apply immediately
  if (url.endsWith('/js/config.js')) {
    return;
  }

  // 4. Network-First for HTML pages so deploys apply immediately on phones
  if (req.mode === 'navigate' || url.endsWith('.html') || url === self.location.origin + '/') {
    event.respondWith(
      caches.open(APP_CACHE).then(async (cache) => {
        try {
          const fresh = await fetch(req);
          if (fresh.ok) cache.put(req, fresh.clone());
          return fresh;
        } catch (_) {
          return (await cache.match(req)) || (await cache.match('/index.html'));
        }
      })
    );
    return;
  }

  // 5. Stale-While-Revalidate for CSS/JS/CDN scripts
  if (url.startsWith(self.location.origin) || url.includes('cdnjs.cloudflare.com')) {
    event.respondWith(
      caches.open(APP_CACHE).then(async (cache) => {
        const cached = await cache.match(req);
        const networkPromise = fetch(req)
          .then((fresh) => {
            if (fresh.ok) cache.put(req, fresh.clone());
            return fresh;
          })
          .catch(() => cached);
        return cached || networkPromise;
      })
    );
  }
});
