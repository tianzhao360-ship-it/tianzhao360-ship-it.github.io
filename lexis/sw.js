const CACHE = 'lexis-v2.1.1';
const SHELL = [
  '/lexis/',
  '/lexis/index.html',
  '/lexis/styles.css?v=2.1.0',
  '/lexis/manifest.webmanifest',
  '/lexis/icon-180.png',
  '/lexis/icon-512.png',
  '/lexis/js/idb_cache.js',
  '/lexis/js/fsrs.js',
  '/lexis/js/store.js',
  '/lexis/js/audio.js',
  '/lexis/js/app.js?v=2.1.0',
  '/lexis/data/vocab_core.json',
  '/lexis/data/audio_manifest.json'
];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE)
      .then(c => c.addAll(SHELL).catch(() => {}))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('lexis-') && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

/**
 * Cache-First + Silent Background Revalidate for ALL same-origin assets!
 * Never blocks iPhone app startup waiting for slow/flaky GitHub CDN!
 */
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;

  // Audio & immutable data: pure Cache-First
  if (url.pathname.endsWith('.m4a') || url.pathname.endsWith('.png')) {
    e.respondWith(
      caches.match(req).then(hit => hit || fetch(req).then(res => {
        if (res.ok) {
          const cl = res.clone();
          caches.open(CACHE).then(c => c.put(req, cl));
        }
        return res;
      }))
    );
    return;
  }

  // HTML / CSS / JS / JSON: Instant Cache-First + background silent refresh
  e.respondWith(
    caches.match(req).then(cached => {
      const net = fetch(req).then(res => {
        if (res.ok) {
          const cl = res.clone();
          caches.open(CACHE).then(c => c.put(req, cl));
        }
        return res;
      }).catch(() => cached);
      return cached || net;
    })
  );
});
