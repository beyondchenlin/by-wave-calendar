import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../src/public/auth-guard.js", import.meta.url), "utf8");
type AccountGuard = { id: string; isCurrent(): boolean; block(): void };
type Listener = (event: unknown) => void;

function mount(options: { id?: string; path?: string; storage?: Map<string, string>; storageUnavailable?: boolean; storageWriteFails?: boolean; meta?: boolean } = {}) {
  const storage = options.storage ?? new Map<string, string>();
  const windowListeners = new Map<string, Listener[]>();
  const documentListeners = new Map<string, Listener[]>();
  const add = (map: Map<string, Listener[]>, name: string, listener: Listener) => {
    map.set(name, [...(map.get(name) || []), listener]);
  };
  const events: string[] = [];
  const fetch = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(
    async () => Response.json({ user: { id: options.id ?? "account-a" } }),
  );
  const localStorage = {
    getItem: (key: string) => {
      if (options.storageUnavailable) throw new Error("storage blocked");
      return storage.get(key) ?? null;
    },
    setItem: (key: string, value: string) => {
      if (options.storageUnavailable || options.storageWriteFails) throw new Error("storage blocked");
      storage.set(key, value);
    },
  };
  const document = {
    querySelector: (selector: string) => options.meta !== false && selector === 'meta[name="bwc-account"]' ? { content: options.id ?? "account-a" } : null,
    documentElement: { style: { visibility: "" } },
    visibilityState: "visible",
    addEventListener: (name: string, listener: Listener) => add(documentListeners, name, listener),
  };
  const window = {
    location: { origin: "https://calendar.test", pathname: options.path ?? "/app/home", href: "", replace: vi.fn(), reload: vi.fn() },
    localStorage, fetch,
    bwcAccount: undefined as AccountGuard | undefined,
    addEventListener: (name: string, listener: Listener) => add(windowListeners, name, listener),
    dispatchEvent: (event: Event) => {
      events.push(event.type);
      for (const listener of windowListeners.get(event.type) || []) listener(event);
      return true;
    },
  };
  runInNewContext(source, { window, document, URL, Headers, Event });
  const fire = (name: string, event: unknown = {}, onDocument = false) => {
    for (const listener of (onDocument ? documentListeners : windowListeners).get(name) || []) listener(event);
  };
  const headers = (index = 0) => new Headers(fetch.mock.calls[index]![1]?.headers);
  return { window, document, storage, fetch, fire, headers, events, account: window.bwcAccount! };
}

describe("account-bound browser session guard", () => {
  it("binds string, URL and Request API inputs while preserving caller headers", async () => {
    const app = mount();
    const original = { "X-Feature": "home" };
    await app.window.fetch("/api/events", { headers: original });
    await app.window.fetch(new URL("https://calendar.test/api/v1/auth/me"));
    const request = new Request("https://calendar.test/api/events", { headers: { "X-Request": "kept", "X-Overridden": "old" } });
    await app.window.fetch(request, { headers: new Headers({ "X-Overridden": "new" }) });
    for (let i = 0; i < 3; i++) expect(app.headers(i).get("x-bwc-account")).toBe("account-a");
    expect(app.headers(0).get("x-feature")).toBe("home");
    expect(app.headers(2).get("x-request")).toBe("kept");
    expect(app.headers(2).get("x-overridden")).toBe("new");
    expect(request.headers.has("x-bwc-account")).toBe(false);
    expect(original).toEqual({ "X-Feature": "home" });
    expect(app.window.location.replace).not.toHaveBeenCalled();
  });

  it("retains the offline store's explicit expected-account header", async () => {
    const app = mount();
    await app.window.fetch("/api/events/1", { headers: { "x-bwc-account": "store-account" } });
    expect(app.headers().get("x-bwc-account")).toBe("store-account");
  });

  it.each(["https://elsewhere.test/api/events", "/api/auth/login", "/api/v1/auth/login-mfa-verify"])("does not leak the account or turn an auth-action error into a session redirect: %s", async url => {
    const app = mount();
    app.fetch.mockResolvedValue(new Response("", { status: 401 }));
    await app.window.fetch(url);
    expect(app.headers().has("x-bwc-account")).toBe(false);
    expect(app.window.location.replace).not.toHaveBeenCalled();
  });

  it.each([
    [401, { error: "unauthorized" }],
    [409, { error: "account_mismatch" }],
    [409, { error: { code: "account_mismatch" } }],
    [403, { error: "csrf_invalid" }],
  ])("freezes the old page for a confirmed session error %s without consuming the response body", async (status, payload) => {
    const app = mount();
    app.fetch.mockResolvedValue(Response.json(payload, { status }));
    const result = await app.window.fetch("/api/events");
    expect(await result.json()).toEqual(payload);
    expect(app.account.isCurrent()).toBe(false);
    expect(app.document.documentElement.style.visibility).toBe("hidden");
    expect(app.window.location.replace).toHaveBeenCalledExactlyOnceWith("/login");
    expect(app.events).toEqual(["bwc-account-changed"]);
    app.account.block();
    expect(app.events).toHaveLength(1);
  });

  it.each([
    [403, { error: "forbidden" }],
    [409, { error: { code: "conflict" } }],
  ])("leaves ordinary operation errors %s to the caller", async (status, payload) => {
    const app = mount();
    app.fetch.mockResolvedValue(Response.json(payload, { status }));
    const result = await app.window.fetch("/api/events");
    expect(await result.json()).toEqual(payload);
    expect(app.account.isCurrent()).toBe(true);
    expect(app.window.location.replace).not.toHaveBeenCalled();
  });

  it("publishes a new login and freezes an older tab before it can use the new session", async () => {
    const storage = new Map<string, string>();
    const old = mount({ id: "account-a", storage });
    const current = mount({ id: "account-b", storage });
    old.fire("storage", { key: "bwc.activeAccount", newValue: "account-b" });
    expect(current.account.isCurrent()).toBe(true);
    expect(old.account.isCurrent()).toBe(false);
    expect(old.document.documentElement.style.visibility).toBe("hidden");
    await expect(old.window.fetch("/api/events", { method: "POST" })).rejects.toThrow("account_changed");
    expect(old.fetch).not.toHaveBeenCalled();
  });

  it("checks storage before protected requests even when a storage event was missed", async () => {
    const app = mount();
    app.storage.set("bwc.activeAccount", "account-b");
    await expect(app.window.fetch("/api/events")).rejects.toThrow("account_changed");
    expect(app.fetch).not.toHaveBeenCalled();
    expect(app.window.location.replace).toHaveBeenCalledExactlyOnceWith("/login");
  });

  it("publishes logout from a public page without redirecting that page", () => {
    const storage = new Map<string, string>();
    const old = mount({ id: "account-a", storage });
    const publicPage = mount({ id: "", path: "/", storage });
    expect(storage.get("bwc.activeAccount")).toBe("");
    old.fire("storage", { key: "bwc.activeAccount", newValue: "" });
    expect(old.window.location.replace).toHaveBeenCalledExactlyOnceWith("/login");
    expect(publicPage.window.location.replace).not.toHaveBeenCalled();
  });

  it("does not republish stale identity on a back-forward cache restore", () => {
    const app = mount();
    app.storage.set("bwc.activeAccount", "account-b");
    app.fire("pageshow", { persisted: true });
    expect(app.storage.get("bwc.activeAccount")).toBe("account-b");
    expect(app.fetch).not.toHaveBeenCalled();
    expect(app.window.location.replace).toHaveBeenCalledExactlyOnceWith("/login");
  });

  it("uses a no-store, account-bound foreground identity probe", async () => {
    const app = mount();
    app.fire("pageshow", { persisted: true });
    await Promise.resolve();
    expect(app.fetch).toHaveBeenCalledWith("/api/v1/auth/me", expect.objectContaining({
      credentials: "same-origin", cache: "no-store",
    }));
    expect(app.headers().get("x-bwc-account")).toBe("account-a");
  });

  it("keeps server-enforced account binding when browser storage is unavailable", async () => {
    const app = mount({ storageUnavailable: true });
    await app.window.fetch("/api/events");
    expect(app.headers().get("x-bwc-account")).toBe("account-a");
    expect(app.account.isCurrent()).toBe(true);
  });

  it("binds htmx API calls and blocks a confirmed account mismatch response", () => {
    const app = mount();
    const detail = { path: "/api/events", headers: { "X-Feature": "htmx" } as Record<string, string> };
    app.fire("htmx:configRequest", { detail, preventDefault: vi.fn() }, true);
    expect(detail.headers["X-BWC-Account"]).toBe("account-a");
    expect(detail.headers["X-Feature"]).toBe("htmx");
    app.fire("htmx:responseError", {
      detail: { xhr: { status: 409, responseText: JSON.stringify({ error: "account_mismatch" }) }, pathInfo: { requestPath: "/api/events" } },
    }, true);
    expect(app.account.isCurrent()).toBe(false);
    expect(app.window.location.replace).toHaveBeenCalledExactlyOnceWith("/login");
  });
});

describe("account-guard race and storage degradation", () => {
  it("rejects a late successful response after the active account changes", async () => {
    const app = mount();
    let finish!: (response: Response) => void;
    app.fetch.mockImplementationOnce(() => new Promise<Response>(resolve => { finish = resolve; }));
    const pending = app.window.fetch("/api/events");
    app.storage.set("bwc.activeAccount", "account-b");
    finish(Response.json({ events: [{ summary: "old-account-plan" }] }));
    await expect(pending).rejects.toMatchObject({ code: "account_mismatch" });
    expect(app.document.documentElement.style.visibility).toBe("hidden");
    expect(app.events).toEqual(["bwc-account-changed"]);
  });

  it("uses a typed identity error before sending when another account is already active", async () => {
    const app = mount();
    app.storage.set("bwc.activeAccount", "account-b");
    await expect(app.window.fetch("/api/events")).rejects.toMatchObject({ code: "account_mismatch" });
    expect(app.fetch).not.toHaveBeenCalled();
  });

  it("does not misread an unwritable old marker as a switch on a freshly authenticated document", async () => {
    const app = mount({ storage: new Map([["bwc.activeAccount", "old-account"]]), storageWriteFails: true });
    await app.window.fetch("/api/events");
    expect(app.headers().get("x-bwc-account")).toBe("account-a");
    expect(app.window.location.replace).not.toHaveBeenCalled();
    expect(app.account.isCurrent()).toBe(true);
  });

  it("freezes and reloads a resumed page when storage cannot provide a cross-tab identity signal", () => {
    const app = mount({ storageUnavailable: true });
    app.fire("blur");
    app.fire("focus");
    expect(app.account.isCurrent()).toBe(false);
    expect(app.document.documentElement.style.visibility).toBe("hidden");
    expect(app.events).toEqual(["bwc-account-changed"]);
    expect(app.window.location.reload).toHaveBeenCalledTimes(1);
    expect(app.fetch).not.toHaveBeenCalled();
  });

  it("does not loop reload on the initial focus of a storage-restricted page", () => {
    const app = mount({ storageUnavailable: true });
    app.fire("focus");
    expect(app.window.location.reload).not.toHaveBeenCalled();
    expect(app.fetch).toHaveBeenCalledTimes(1);
    expect(app.headers().get("x-bwc-account")).toBe("account-a");
  });

  it("retains session-expiry protection for an old document without the account meta tag", async () => {
    const app = mount({ meta: false });
    app.fetch.mockResolvedValue(new Response("", { status: 401 }));
    await app.window.fetch("/api/events");
    expect(app.headers().has("x-bwc-account")).toBe(false);
    expect(app.window.location.replace).toHaveBeenCalledExactlyOnceWith("/login");
  });
});
