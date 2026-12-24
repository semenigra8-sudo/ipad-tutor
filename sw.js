/* Service worker v5: сеть в приоритете (свежие файлы, когда есть интернет),
   кэш — запасной, чтобы приложение с экрана «Домой» открывалось и без сети.
   Запросы к API сервисов ИИ (чужой origin) не перехватываются. */
const CACHE = 'tutor-v14';
const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './manifest.webmanifest',
  './vendor/tesseract/tesseract.min.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png'
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => Promise.all(ASSETS.map((u) =>
        fetch(new Request(u, { cache: 'reload' }))
          .then((r) => { if (r && r.ok) return c.put(u, r); throw new Error('bad ' + u); })
      )))
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    const ours = keys.filter((k) => k.indexOf('tutor-') === 0);
    const hadOld = ours.some((k) => k !== CACHE);
    await Promise.all(ours.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
    // Если на устройстве была старая версия приложения (кэш tutor-v1/v2),
    // перезагружаем открытые страницы, чтобы они сразу получили новый код.
    if (hadOld) {
      const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      // navigate() не ждём: новая навигация обслуживается уже этим SW после активации
      for (const c of list) {
        try { const p = c.navigate(c.url); if (p && p.catch) p.catch(() => {}); } catch {}
      }
    }
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  let url;
  try { url = new URL(req.url); } catch { return; }
  if (url.origin !== self.location.origin) return;

  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      // cache: no-cache — сверяемся с сервером (ETag), чтобы после обновления
      // GitHub Pages не отдал старый файл из HTTP-кэша браузера
      const res = await fetch(req, { cache: 'no-cache' });
      if (res && res.ok) cache.put(req, res.clone()).catch(() => {});
      return res;
    } catch {
      const cached = await cache.match(req, { ignoreSearch: true });
      if (cached) return cached;
      const shell = await cache.match('./index.html', { ignoreSearch: true });
      if (shell) return shell;
      return new Response('Нет сети', {
        status: 503,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' }
      });
    }
  })());
});
