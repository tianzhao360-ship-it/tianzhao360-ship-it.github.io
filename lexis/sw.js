const CACHE = 'lexis-v2.0.0';
const CORE = [
  '/lexis/',
  '/lexis/index.html',
  '/lexis/styles.css?v=2.0.0',
  '/lexis/manifest.webmanifest',
  '/lexis/icon-180.png',
  '/lexis/icon-512.png',
  '/lexis/js/fsrs.js',
  '/lexis/js/store.js',
  '/lexis/js/audio.js',
  '/lexis/js/app.js?v=2.0.0',
  '/lexis/data/vocab.json',
  '/lexis/data/audio_manifest.json'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(CORE).catch(() => {})).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('lexis-') && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;

  if (url.pathname.endsWith('.m4a') || url.pathname.endsWith('.json') || url.pathname.endsWith('.png')) {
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

  e.respondWith(
    fetch(req)
      .then(res => {
        if (res.ok) {
          const cl = res.clone();
          caches.open(CACHE).then(c => c.put(req, cl));
        }
        return res;
      })
      .catch(() => caches.match(req))
  );
});
