const CACHE = 'lexis-v1.0.0';
const CORE = [
  '/lexis/',
  '/lexis/index.html',
  '/lexis/styles.css',
  '/lexis/manifest.webmanifest',
  '/lexis/icon-180.png',
  '/lexis/icon-512.png',
  '/lexis/js/fsrs.js',
  '/lexis/js/linguistics.js',
  '/lexis/js/store.js',
  '/lexis/js/audio.js',
  '/lexis/js/ai.js',
  '/lexis/js/app.js',
  '/lexis/data/cet6.json',
  '/lexis/data/spoken.json',
  '/lexis/data/grammar.json'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE)
      .then(cache => cache.addAll(CORE).catch(() => {}))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('lexis-') && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;

  // Network-first for HTML/JS/CSS, cache-first for JSON & audio
  if (url.pathname.endsWith('.json') || url.pathname.endsWith('.mp3') || url.pathname.endsWith('.png')) {
    event.respondWith(
      caches.match(req).then(hit => hit || fetch(req).then(res => {
        if (res.ok) {
          const clone = res.clone();
          caches.open(CACHE).then(c => c.put(req, clone));
        }
        return res;
      }))
    );
    return;
  }

  event.respondWith(
    fetch(req)
      .then(res => {
        if (res.ok) {
          const clone = res.clone();
          caches.open(CACHE).then(c => c.put(req, clone));
        }
        return res;
      })
      .catch(() => caches.match(req))
  );
});
