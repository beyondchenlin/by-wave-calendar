// The builder prepends the version, cache prefix and the four public icon paths.
const root = self.registration.scope;
const urls = ["", "manifest.webmanifest", ...icons].map(file => new URL(file, root).href);
const fresh = url => new Request(url, { cache: "reload", credentials: "omit", redirect: "error" });

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(version);
    await cache.addAll(urls.map(fresh));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    await self.clients.claim();
    for (const key of await caches.keys()) {
      if (key.startsWith(prefix) && key !== version) await caches.delete(key);
    }
  })());
});

// A registered worker may outlive its cache. Restore only the app's public
// resources. A failed write must not prevent the online page from opening.
async function resource(url) {
  const cache = await caches.open(version).catch(() => null);
  const cached = await cache?.match(url).catch(() => null);
  if (cached) return cached;
  const response = await fetch(fresh(url));
  if (cache && response.ok && response.type === "basic") {
    await cache.put(url, response.clone()).catch(() => {});
  }
  return response;
}

self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") return;
  const u = new URL(event.request.url);
  u.search = u.hash = "";
  const url = [root + "index.html", root + "install.html"].includes(u.href) ? root : u.href;
  if (urls.includes(url)) event.respondWith(resource(url));
});

self.addEventListener("message", event => {
  const port = event.ports[0];
  if (event.data !== "tangyou:offline-ready" || !port) return;
  event.waitUntil((async () => {
    try {
      const cache = await caches.open(version);
      const checks = await Promise.all(urls.map(async url => {
        if (!await cache.match(url)) await resource(url);
        return !!(await cache.match(url))?.ok;
      }));
      port.postMessage(checks.every(Boolean));
    } catch {
      port.postMessage(false);
    }
  })());
});
