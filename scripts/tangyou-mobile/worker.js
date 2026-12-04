'use strict';
const CACHE = 'tangyou-v11-__SCOPE__-r1';
const CORE_SHELL = './';
const STATIC_ASSETS = [
  './manifest.webmanifest',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png'
];

async function cleanResponse(res) {
  if (!res) return null;
  if (!res.redirected) return res;
  const body = await res.arrayBuffer();
  return new Response(body, { status: res.status, statusText: res.statusText, headers: new Headers(res.headers) });
}

async function cacheUrl(cache, reqUrl, storeKey) {
  const res = await fetch(reqUrl, { cache: 'no-cache' });
  if (!res || !res.ok) throw new Error('Failed to fetch ' + reqUrl);
  const clean = await cleanResponse(res);
  await cache.put(storeKey || reqUrl, clean);
}

self.addEventListener('install', ev => {
  ev.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cacheUrl(cache, './', CORE_SHELL);
    await Promise.all(STATIC_ASSETS.map(u => cacheUrl(cache, u, u)));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', ev => {
  ev.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => /^tangyou-(?:v\d+-)?__SCOPE__-/.test(k) && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', ev => {
  if (ev.data === 'tangyou:offline-ready' && ev.ports && ev.ports[0]) {
    ev.waitUntil((async () => {
      try {
        const cache = await caches.open(CACHE);
        const [hasShell, hasManifest] = await Promise.all([
          cache.match(CORE_SHELL),
          cache.match('./manifest.webmanifest')
        ]);
        ev.ports[0].postMessage(!!(hasShell && hasManifest));
      } catch {
        ev.ports[0].postMessage(false);
      }
    })());
  }
});

self.addEventListener('fetch', ev => {
  const req = ev.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    ev.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const cached = await cache.match(CORE_SHELL);
      const netFetch = fetch(req).then(async res => {
        if (res && res.ok && res.type === 'basic') {
          const clean = await cleanResponse(res.clone());
          if (clean) await cache.put(CORE_SHELL, clean);
        }
        return res;
      }).catch(() => null);
      if (cached) {
        ev.waitUntil(netFetch);
        return cached;
      }
      const fresh = await netFetch;
      return fresh || new Response('离线缓存尚未就绪，请联网刷新一次。', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    })());
    return;
  }

  ev.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(req, { ignoreSearch: true });
    const netFetch = fetch(req).then(async res => {
      if (res && res.ok && res.type === 'basic') {
        const clean = await cleanResponse(res.clone());
        if (clean) await cache.put(req, clean);
      }
      return res;
    }).catch(() => null);
    if (cached) {
      ev.waitUntil(netFetch);
      return cached;
    }
    return (await netFetch) || Response.error();
  })());
});
