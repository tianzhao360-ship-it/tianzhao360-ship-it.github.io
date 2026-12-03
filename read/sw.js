// 静读 · Service Worker（网络优先，离线回退本地缓存；支持全本分卷离线保存）
const CACHE = 'jingdu-v2';
const CORE_FILES = [
  '/read/',
  '/read/index.html',
  '/read/styles.css?v=1.1.0',
  '/read/db.js?v=1.1.0',
  '/read/app.js?v=1.1.0',
  '/read/manifest.webmanifest',
  '/read/icon-180.png',
  '/read/icon-512.png',
  '/read/data/catalog.json'
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CORE_FILES)));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((ks) =>
      Promise.all(ks.filter((k) => k.startsWith('jingdu-') && k !== CACHE).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (!url.pathname.startsWith('/read/')) return;

  // 书库 JSON 采用缓存优先 + 后台更新，离线秒开
  if (url.pathname.startsWith('/read/data/')) {
    e.respondWith(
      caches.match(e.request).then((cached) => {
        const net = fetch(e.request).then((r) => {
          if (r && r.ok) {
            const copy = r.clone();
            caches.open(CACHE).then((c) => c.put(e.request, copy));
          }
          return r;
        }).catch(() => cached);
        return cached || net;
      })
    );
    return;
  }

  // 应用壳文件网络优先，断网回退缓存
  e.respondWith(
    fetch(e.request)
      .then((r) => {
        if (r && r.ok) {
          const copy = r.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return r;
      })
      .catch(() => caches.match(e.request).then((r) => r || caches.match('/read/index.html')))
  );
});
