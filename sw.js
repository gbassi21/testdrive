/* Guarda o site no aparelho para abrir sem internet.
   Rede primeiro: com conexão, sempre usa a versão mais nova. */
const CACHE = 'testdrive-1';
const FILES = ['./', 'index.html', 'style.css', 'qr.js', 'app.js', 'manifest.webmanifest', 'icon.svg'];
const JSQR = 'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js';

self.addEventListener('install', e => e.waitUntil((async () => {
  const c = await caches.open(CACHE);
  await c.addAll(FILES);
  await c.add(JSQR).catch(() => {});
  await self.skipWaiting();
})()));

self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('testdrive-') && k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));

self.addEventListener('fetch', e => {
  const own = e.request.url.startsWith(self.registration.scope);
  if (e.request.method !== 'GET' || !(own || e.request.url === JSQR)) return;
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    const saved = await c.match(e.request, { ignoreSearch: own });
    if (!own && saved) return saved;
    try {
      const r = await fetch(e.request, own ? { signal: AbortSignal.timeout(saved ? 3000 : 20000) } : undefined);
      if (r.ok) c.put(e.request, r.clone());
      return r;
    } catch (err) {
      if (saved) return saved;
      throw err;
    }
  })());
});
