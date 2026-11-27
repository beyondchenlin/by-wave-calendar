import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../src/public/sw.js", import.meta.url), "utf8");
const origin = "https://calendar.test";
const currentCache = "bwc-shell-__ASSET_VERSION__";
type WorkerEvent = {
  request?: Request;
  waitUntil?: (promise: Promise<unknown>) => void;
  respondWith?: (promise: Promise<Response>) => void;
};

function worker() {
  const handlers = new Map<string, (event: WorkerEvent) => void>();
  const buckets = new Map<string, Map<string, Response>>();
  const keyOf = (request: string | Request) => new URL(typeof request === "string" ? request : request.url, origin).href;
  const fetch = vi.fn<(request: string | Request) => Promise<Response>>(async () => new Response("network"));
  const cacheFor = (name: string) => {
    let rows = buckets.get(name);
    if (!rows) { rows = new Map(); buckets.set(name, rows); }
    const entries = rows;
    return {
      keys: async () => [...entries.keys()].map(url => new Request(url)),
      delete: async (request: string | Request) => entries.delete(keyOf(request)),
      put: async (request: string | Request, response: Response) => { entries.set(keyOf(request), response); },
      addAll: async (requests: string[]) => {
        for (const request of requests) entries.set(keyOf(request), await fetch(request));
      },
    };
  };
  const caches = {
    open: async (name: string) => cacheFor(name),
    keys: async () => [...buckets.keys()],
    delete: vi.fn(async (name: string) => buckets.delete(name)),
    match: vi.fn(async (request: Request) => {
      for (const rows of buckets.values()) {
        const found = rows.get(keyOf(request));
        if (found) return found.clone();
      }
      return undefined;
    }),
  };
  const indexedDB = { deleteDatabase: vi.fn(), open: vi.fn() };
  runInNewContext(source, {
    self: {
      location: { origin },
      addEventListener: (kind: string, handler: (event: WorkerEvent) => void) => handlers.set(kind, handler),
      skipWaiting: vi.fn(),
      clients: { claim: vi.fn() },
    },
    caches, indexedDB, fetch, URL, Response,
  });
  const lifecycle = async (kind: string) => {
    const promises: Promise<unknown>[] = [];
    handlers.get(kind)!({ waitUntil: promise => { promises.push(promise); } });
    await Promise.all(promises);
  };
  const request = (path: string) => {
    let response: Promise<Response> | undefined;
    handlers.get("fetch")!({
      request: new Request(new URL(path, origin)),
      respondWith: promise => { response = promise; },
    });
    return response;
  };
  const seed = async (name: string, path: string, value: string) => {
    await cacheFor(name).put(path, new Response(value));
  };
  return { buckets, caches, indexedDB, fetch, lifecycle, request, seed };
}

describe("service-worker account privacy and offline assets", () => {
  it("pre-caches public static assets without requesting authenticated pages", async () => {
    const app = worker();
    await app.lifecycle("install");
    expect(app.fetch).toHaveBeenCalled();
    for (const [request] of app.fetch.mock.calls) {
      const path = new URL(typeof request === "string" ? request : request.url, origin).pathname;
      expect(path.startsWith("/static/")).toBe(true);
    }
    expect([...app.buckets.get(currentCache)!.keys()]).toEqual([origin + "/static/css/styles.css"]);
  });

  it("removes legacy private HTML from its own current cache while retaining static files and other apps", async () => {
    const app = worker();
    await app.seed(currentCache, "/app", "previous-account");
    await app.seed(currentCache, "/", "previous-account-root");
    await app.seed(currentCache, "/app/home?date=2026-11-27", "previous-home");
    await app.seed(currentCache, "/static/css/styles.css", "style");
    await app.seed("bwc-shell-old-version", "/app", "old-account");
    await app.seed("other-app-cache", "/private", "unrelated-data");
    await app.lifecycle("activate");
    expect([...app.buckets.get(currentCache)!.keys()]).toEqual([origin + "/static/css/styles.css"]);
    expect(app.buckets.has("bwc-shell-old-version")).toBe(false);
    expect(await app.buckets.get("other-app-cache")!.get(origin + "/private")!.text()).toBe("unrelated-data");
    expect(app.indexedDB.deleteDatabase).not.toHaveBeenCalled();
    expect(app.indexedDB.open).not.toHaveBeenCalled();
  });

  it.each(["/app", "/app/home", "/app/profile", "/"])("never serves another account's cached HTML for %s when the network fails", async path => {
    const app = worker();
    await app.seed(currentCache, path, "SECRET_PREVIOUS_ACCOUNT");
    app.fetch.mockRejectedValue(new Error("offline"));
    const response = await app.request(path);
    expect(response?.status).toBe(503);
    const body = await response!.text();
    expect(body).not.toContain("SECRET_PREVIOUS_ACCOUNT");
    expect(body).toContain("/reset-pwa");
    expect(app.caches.match).not.toHaveBeenCalled();
  });

  it("passes through the current network page and does not cache its private body", async () => {
    const app = worker();
    app.fetch.mockResolvedValue(new Response("current-account-page"));
    expect(await (await app.request("/app/profile"))!.text()).toBe("current-account-page");
    expect(app.buckets.size).toBe(0);
  });

  it("keeps static assets available offline", async () => {
    const app = worker();
    await app.seed(currentCache, "/static/css/styles.css", "offline-style");
    app.fetch.mockRejectedValue(new Error("offline"));
    expect(await (await app.request("/static/css/styles.css"))!.text()).toBe("offline-style");
    expect(app.fetch).not.toHaveBeenCalled();
  });

  it.each(["/api/events?from=x", "/api/v1/auth/me", "/ics/example", "/login", "/admin", "/reset-pwa"])("leaves protected or explicit recovery requests %s to the network", path => {
    const app = worker();
    expect(app.request(path)).toBeUndefined();
    expect(app.fetch).not.toHaveBeenCalled();
    expect(app.caches.match).not.toHaveBeenCalled();
  });
});
