/* Service Worker — Salto no Rio Iapó
 * - Network-First para data/*.json (conteúdo sempre atualizado quando online)
 * - Cache-First para o shell (HTML/CSS/JS), ícones e sprites
 * Troque CACHE_VERSION a cada deploy para renovar o shell.
 */
const CACHE_VERSION = 'v2026.12.03-114210';
const SHELL_CACHE = `salto-iapo-shell-${CACHE_VERSION}`;
const DATA_CACHE = `salto-iapo-data-${CACHE_VERSION}`;

const SHELL_FILES = [
  './',
  './index.html',
  './manifest.json',
  './css/style.css',
  './js/main.js',
  './js/state.js',
  './js/physics.js',
  './js/renderer.js',
  './js/audio.js',
  './js/ui.js',
  './data/game-data.json',
  './assets/icons/icon.svg',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
  './assets/icons/icon-maskable-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      // cache: 'reload' = busca no servidor, nunca no cache do navegador (senão a versão nova podia levar arquivo antigo)
      .then((cache) => cache.addAll(SHELL_FILES.map((u) => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((k) => k.startsWith('salto-iapo-') && k !== SHELL_CACHE && k !== DATA_CACHE)
          .map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

function isDataRequest(url) {
  return /\/data\/[^/]+\.json$/.test(url.pathname);
}

async function networkFirst(request) {
  const cache = await caches.open(DATA_CACHE);
  try {
    const response = await fetch(request, { cache: 'no-store' });
    if (response.ok) cache.put(request, response.clone());
    return response;
  } catch (err) {
    // só no cache DESTE jogo (no mesmo endereço pode haver o cache de outro jogo de Sapolândia)
    const cached = (await cache.match(request)) || (await (await caches.open(SHELL_CACHE)).match(request));
    if (cached) return cached;
    throw err;
  }
}

async function cacheFirst(request) {
  // só no cache DESTE jogo: caches.match() procuraria também no de outro jogo aberto no mesmo
  // endereço (ex.: localhost:8080) e misturaria os arquivos dos dois
  const shell = await caches.open(SHELL_CACHE);
  const cached = await shell.match(request, { ignoreSearch: true });
  if (cached) return cached;
  try {
    const response = await fetch(request);
    // Só guarda respostas válidas (sprites ausentes retornam 404 e não são cacheados)
    if (response.ok && response.type === 'basic') {
      const cache = await caches.open(SHELL_CACHE);
      cache.put(request, response.clone());
    }
    return response;
  } catch (err) {
    if (request.mode === 'navigate') {
      const fallback = await shell.match('./index.html');
      if (fallback) return fallback;
    }
    return new Response('', { status: 504, statusText: 'Offline' });
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (isDataRequest(url)) {
    event.respondWith(networkFirst(request));
  } else {
    event.respondWith(cacheFirst(request));
  }
});
