// 网络优先：有网时拉取最新页面并更新缓存，离线时自动回退本地缓存
const CACHE = 'xiaoyue-v5';
const FILES = [
  '/xiaoyue/',
  '/xiaoyue/index.html',
  '/xiaoyue/styles.css',
  '/xiaoyue/quotes.js',
  '/xiaoyue/fx.js',
  '/xiaoyue/app.js',
  '/xiaoyue/manifest.webmanifest',
  '/xiaoyue/icon-180.png',
  '/xiaoyue/icon-512.png'
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((ks) =>
      Promise.all(ks.filter((k) => k.startsWith('xiaoyue-') && k !== CACHE).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    fetch(e.request)
      .then((r) => {
        if (r && r.ok) {
          const copy = r.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return r;
      })
      .catch(() => caches.match(e.request).then((r) => r || caches.match('/xiaoyue/index.html')))
  );
});
