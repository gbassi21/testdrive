/* Guarda o site no aparelho para abrir sem internet.
   Rede primeiro: com conexão, sempre confere se há versão mais nova, sem misturar
   arquivos antigos que o navegador tenha guardado.
   A cada publicação, aumente o número abaixo: é ele que avisa os aparelhos da versão nova. */
const CACHE = 'testdrive-24';
const FILES = ['./', 'index.html', 'style.css', 'qr.js', 'planilha.js', 'termo.js', 'contrato.js','logo/word/media/image1.png', 'leitor.js', 'assinatura.js', 'demo.js', 'equipe.js', 'documento.js', 'app.js', 'manifest.webmanifest', 'icon.svg', 'kuruma.svg'];
const LIBS = ['https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js', 'https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js'];
/* Leitor da CNH e de PDF: versões fixas, guardadas no primeiro uso */
const READER = /^https:\/\/cdn\.jsdelivr\.net\/npm\/(tesseract\.js|tesseract\.js-core|@tesseract\.js-data\/por|pdfjs-dist)@/;

self.addEventListener('install', e => e.waitUntil((async () => {
  const c = await caches.open(CACHE);
  await c.addAll(FILES.map(u => new Request(u, { cache: 'reload' })));
  await Promise.all(LIBS.map(u => c.add(u).catch(() => {})));
  await self.skipWaiting();
})()));

self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('testdrive-') && k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));

self.addEventListener('fetch', e => {
  const own = e.request.url.startsWith(self.registration.scope);
  if (e.request.method !== 'GET' || !(own || LIBS.includes(e.request.url) || READER.test(e.request.url))) return;
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    const saved = await c.match(e.request, { ignoreSearch: own });
    if (!own && saved) return saved;
    try {
      /* De fora, pede pelo endereço: assim a resposta pode ser conferida e guardada */
      const r = own ? await fetch(e.request, { cache: 'no-cache', signal: AbortSignal.timeout(saved ? 3000 : 20000) }) : await fetch(e.request.url);
      if (r.ok) c.put(e.request, r.clone());
      return r;
    } catch (err) {
      if (saved) return saved;
      throw err;
    }
  })());
});
