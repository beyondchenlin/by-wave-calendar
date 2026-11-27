import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

const source = readFileSync(new URL("../src/public/event-store.js", import.meta.url), "utf8");
type Row = Record<string, unknown>;
type Table = { keyPath: string; next: number; rows: Map<unknown, Row> };
type MemoryDatabase = Map<string, Table>;

function memoryIndexedDB() {
  const databases = new Map<string, MemoryDatabase>();
  const control: { failStore: string | null; afterRequest: ((store: string) => void) | null } = { failStore: null, afterRequest: null };
  // 模拟浏览器的提交/回滚边界；账户与队列策略仍执行真实脚本。
  const indexedDB = {
    open: vi.fn((name: string) => {
      const fresh = !databases.has(name);
      const tables = databases.get(name) ?? new Map<string, Table>();
      databases.set(name, tables);
      const db = {
        objectStoreNames: { contains: (key: string) => tables.has(key) },
        createObjectStore(key: string, options: { keyPath: string }) {
          tables.set(key, { keyPath: options.keyPath, next: 1, rows: new Map() });
          return { createIndex() {} };
        },
        transaction(names: string | string[]) {
          const keys = Array.isArray(names) ? names : [names];
          const draft = new Map(keys.map((key) => [key, structuredClone(tables.get(key)!)]));
          let aborted = false;
          const tx: {
            error?: Error; oncomplete?: () => void; onerror?: () => void; onabort?: () => void;
            abort: () => void; objectStore: (key: string) => unknown;
          } = {
            abort() { aborted = true; queueMicrotask(() => tx.onabort?.()); },
            objectStore(key: string) {
              if (!keys.includes(key)) throw new Error("store not in transaction");
              const table = draft.get(key)!;
              function request(operation: () => unknown) {
                const req: { result?: unknown; onsuccess?: () => void } = {};
                queueMicrotask(() => {
                  if (aborted) return;
                  try {
                    if (control.failStore === key) {
                      control.failStore = null;
                      throw new Error("injected storage failure");
                    }
                    req.result = operation();
                    control.afterRequest?.(key);
                    req.onsuccess?.();
                  } catch (error) {
                    aborted = true;
                    tx.error = error as Error;
                    tx.onerror?.();
                    tx.onabort?.();
                  }
                });
                return req;
              }
              const save = (value: Row) => request(() => {
                const row = structuredClone(value);
                const id = row[table.keyPath] ?? table.next++;
                row[table.keyPath] = id;
                table.rows.set(id, row);
                return id;
              });
              return {
                get: (key: unknown) => request(() => structuredClone(table.rows.get(key))),
                getAll: () => request(() => structuredClone([...table.rows.values()])),
                put: save, add: save,
                delete: (key: unknown) => request(() => table.rows.delete(key)),
                count: () => request(() => table.rows.size),
                clear: () => request(() => table.rows.clear()),
              };
            },
          };
          setTimeout(() => {
            if (aborted) return;
            for (const key of keys) tables.set(key, draft.get(key)!);
            tx.oncomplete?.();
          }, 0);
          return tx;
        },
      };
      const req: { result: typeof db; onupgradeneeded?: () => void; onsuccess?: () => void; onerror?: () => void } = { result: db };
      queueMicrotask(() => { if (fresh) req.onupgradeneeded?.(); req.onsuccess?.(); });
      return req;
    }),
    deleteDatabase: vi.fn(),
  };
  return { databases, indexedDB, control };
}

interface EventStore {
  getCached(window: { from: string; to: string }): Promise<{ events: Row[] }>;
  getAll(window: { from: string; to: string }): Promise<{ events: Row[] }>;
  put(event: Row, calendarId: string): Promise<Row>;
  remove(eventId: string): Promise<void>;
  discardItem(outboxId: number): Promise<void>;
  pendingCount(): Promise<number>;
  listOutbox(): Promise<Row[]>;
  syncOutbox(): Promise<void>;
}
function page(memory: ReturnType<typeof memoryIndexedDB>, userId: string | null) {
  const events = new Map<string, Array<() => void>>();
  const navigator = { onLine: false };
  const guard = { id: userId, current: true, isCurrent: () => guard.current, block: vi.fn(() => {
    guard.current = false;
    for (const cb of events.get("bwc-account-changed") ?? []) cb();
  }) };
  const window: { __bwc: { userId: string } | null; bwcAccount: typeof guard; bwcStore?: EventStore; addEventListener: (kind: string, fn: () => void) => void } = {
    __bwc: userId ? { userId } : null,
    bwcAccount: guard,
    addEventListener(kind, fn) { events.set(kind, [...(events.get(kind) ?? []), fn]); },
  };
  const fetch = vi.fn(async (_url: string, _options: { headers: Record<string, string>; body?: string }) => new Response("{}", { status: 500 }));
  runInNewContext(source, {
    window, navigator, indexedDB: memory.indexedDB,
    document: { querySelector: () => ({ content: "test-csrf" }) },
    fetch, AbortController, setTimeout, clearTimeout, setInterval: () => 0, console,
  });
  return { window, store: window.bwcStore!, navigator, guard, fetch };
}

const range = { from: "2026-11-27T00:00:00.000Z", to: "2026-11-28T00:00:00.000Z" };
const event = (summary: string): Row => ({
  summary, startsAt: "2026-11-27T09:00:00.000Z", endsAt: "2026-11-27T10:00:00.000Z",
});
const databaseName = (id: string) => "bywave-events-account-" + encodeURIComponent(id);
const rows = (memory: ReturnType<typeof memoryIndexedDB>, id: string, store: string) =>
  [...memory.databases.get(databaseName(id))!.get(store)!.rows.values()];

describe("真实事件存储脚本的账户隔离", () => {
  it("缺少服务器账户标识时不打开任何离线数据库", () => {
    const memory = memoryIndexedDB();
    const app = page(memory, null);
    expect(app.window.bwcStore).toBeUndefined();
    expect(memory.indexedDB.open).not.toHaveBeenCalled();
  });

  it("两账户的事件、队列和同步元信息使用各自数据库", async () => {
    const memory = memoryIndexedDB();
    const a = page(memory, "account-a");
    const b = page(memory, "account-b");
    await a.store.put(event("账户甲的离线记录"), "cal-a");
    await b.store.put(event("账户乙的离线记录"), "cal-b");
    expect((await a.store.getCached(range)).events.map((e) => e.summary)).toEqual(["账户甲的离线记录"]);
    expect((await b.store.getCached(range)).events.map((e) => e.summary)).toEqual(["账户乙的离线记录"]);
    expect(await a.store.pendingCount()).toBe(1);
    expect(await b.store.pendingCount()).toBe(1);
    expect(new Set(memory.indexedDB.open.mock.calls.map(([name]) => name)))
      .toEqual(new Set([databaseName("account-a"), databaseName("account-b")]));
    expect([...memory.databases.get(databaseName("account-a"))!.keys()].sort()).toEqual(["events", "meta", "outbox"]);
  });

  it("没有归属信息的旧数据库既不读取、上传，也不删除", async () => {
    const memory = memoryIndexedDB();
    const legacy = new Map<string, Table>([
      ["events", { keyPath: "id", next: 1, rows: new Map([["old", { id: "old", summary: "旧记录" }]]) }],
      ["outbox", { keyPath: "id", next: 2, rows: new Map([[1, { id: 1, payload: { summary: "旧离线编辑" } }]]) }],
    ]);
    memory.databases.set("bywave-events", legacy);
    const before = structuredClone(legacy);
    const app = page(memory, "new-account");
    expect((await app.store.getCached(range)).events).toEqual([]);
    expect(await app.store.pendingCount()).toBe(0);
    expect(memory.databases.get("bywave-events")).toEqual(before);
    expect(memory.indexedDB.open.mock.calls.every(([name]) => name !== "bywave-events")).toBe(true);
    expect(memory.indexedDB.deleteDatabase).not.toHaveBeenCalled();
    expect(app.fetch).not.toHaveBeenCalled();
  });

  it.each([
    [401, { error: "unauthorized" }],
    [403, { error: "csrf_invalid" }],
    [409, { error: "account_mismatch" }],
  ])("身份响应 %i 冻结旧页且原样保全待发送记录", async (status, body) => {
    const memory = memoryIndexedDB();
    const app = page(memory, "account-a");
    await app.store.put(event("必须保留的离线记录"), "cal-a");
    const before = structuredClone(rows(memory, "account-a", "outbox"));
    app.fetch.mockImplementation(async () => new Response(JSON.stringify(body), { status }));
    app.navigator.onLine = true;
    await app.store.syncOutbox();
    expect(app.fetch).toHaveBeenCalledTimes(1);
    expect(app.fetch.mock.calls[0]![1].headers["X-BWC-Account"]).toBe("account-a");
    expect(rows(memory, "account-a", "outbox")).toEqual(before);
    expect(rows(memory, "account-a", "events")[0]!._dirty).toBe(true);
    expect(app.guard.block).toHaveBeenCalled();
    await expect(app.store.getCached(range)).rejects.toThrow("account_mismatch");
    await app.store.syncOutbox();
    expect(app.fetch).toHaveBeenCalledTimes(1);
  });

  it("切号通知后不再读取缓存、写入或发送旧账户队列", async () => {
    const memory = memoryIndexedDB();
    const app = page(memory, "account-a");
    await app.store.put(event("原账户待发送"), "cal-a");
    const before = structuredClone(rows(memory, "account-a", "outbox"));
    app.guard.current = false;
    app.navigator.onLine = true;
    await expect(app.store.getCached(range)).rejects.toThrow("account_mismatch");
    await expect(app.store.put(event("不应写入"), "cal-a")).rejects.toThrow("account_mismatch");
    await app.store.syncOutbox();
    expect(app.fetch).not.toHaveBeenCalled();
    expect(rows(memory, "account-a", "outbox")).toEqual(before);
  });

  it("网络响应迟到且账户已切换时不把返回事件写进旧账户镜像", async () => {
    const memory = memoryIndexedDB();
    const app = page(memory, "account-a");
    let release!: (response: Response) => void;
    let called!: () => void;
    const started = new Promise<void>((resolve) => { called = resolve; });
    app.fetch.mockImplementation(() => { called(); return new Promise<Response>((resolve) => { release = resolve; }); });
    app.navigator.onLine = true;
    const pending = app.store.getAll(range);
    await started;
    app.guard.current = false;
    release(new Response(JSON.stringify({
      events: [{ ...event("不应落盘"), id: "other-event", calendarId: "other-calendar" }],
      calendars: [{ id: "other-calendar" }], nextSyncToken: "other-token",
    }), { status: 200 }));
    await expect(pending).rejects.toThrow("account_mismatch");
    expect(rows(memory, "account-a", "events")).toEqual([]);
  });

  it("同一账户重新打开页面仍能读取并发送先前保留的队列", async () => {
    const memory = memoryIndexedDB();
    const original = page(memory, "account-a");
    await original.store.put(event("恢复后的待发送记录"), "cal-a");
    original.guard.current = false;
    const resumed = page(memory, "account-a");
    expect(await resumed.store.pendingCount()).toBe(1);
    resumed.fetch.mockImplementation(async (_url, options) => new Response(
      JSON.stringify({ ...JSON.parse(options.body!), id: "server-event" }), { status: 201 },
    ));
    resumed.navigator.onLine = true;
    await resumed.store.syncOutbox();
    expect(await resumed.store.pendingCount()).toBe(0);
    expect((await resumed.store.getCached(range)).events[0]!.id).toBe("server-event");
  });
});

describe("镜像和离线队列的原子提交", () => {
  it("写队列失败时不留下没有队列的脏镜像", async () => {
    const memory = memoryIndexedDB();
    const app = page(memory, "account-a");
    memory.control.failStore = "outbox";
    await expect(app.store.put(event("失败编辑"), "cal-a")).rejects.toThrow("injected storage failure");
    expect(rows(memory, "account-a", "events")).toEqual([]);
    expect(rows(memory, "account-a", "outbox")).toEqual([]);
  });

  it("删除入队失败时撤回墓碑，原记录继续可见", async () => {
    const memory = memoryIndexedDB();
    const app = page(memory, "account-a");
    await app.store.getCached(range);
    const original = { ...event("原始记录"), id: "server-event", calendarId: "cal-a" };
    memory.databases.get(databaseName("account-a"))!.get("events")!.rows.set("server-event", original);
    memory.control.failStore = "outbox";
    await expect(app.store.remove("server-event")).rejects.toThrow("injected storage failure");
    expect(rows(memory, "account-a", "events")).toEqual([original]);
    expect(rows(memory, "account-a", "outbox")).toEqual([]);
  });

  it("账号在写入过程中切换时，旧账户镜像与待发送操作仍成对保存", async () => {
    const memory = memoryIndexedDB();
    const app = page(memory, "account-a");
    memory.control.afterRequest = (store) => {
      if (store === "events") { app.guard.current = false; memory.control.afterRequest = null; }
    };
    await app.store.put(event("切号前已开始保存"), "cal-a");
    expect(rows(memory, "account-a", "events")).toHaveLength(1);
    expect(rows(memory, "account-a", "outbox")).toHaveLength(1);
    expect(rows(memory, "account-a", "outbox")[0]!.eventId).toBe(rows(memory, "account-a", "events")[0]!.id);
    expect(app.fetch).not.toHaveBeenCalled();
  });

  it("手动丢弃失败时完整保留镜像和原待发送项", async () => {
    const memory = memoryIndexedDB();
    const app = page(memory, "account-a");
    await app.store.put(event("等待处理"), "cal-a");
    const beforeEvents = structuredClone(rows(memory, "account-a", "events"));
    const beforeOutbox = structuredClone(rows(memory, "account-a", "outbox"));
    memory.control.failStore = "events";
    await expect(app.store.discardItem(Number(beforeOutbox[0]!.id))).rejects.toThrow("injected storage failure");
    expect(rows(memory, "account-a", "events")).toEqual(beforeEvents);
    expect(rows(memory, "account-a", "outbox")).toEqual(beforeOutbox);
  });

  it("手动丢弃成功时镜像与待发送项同时撤销", async () => {
    const memory = memoryIndexedDB();
    const app = page(memory, "account-a");
    await app.store.put(event("主动撤销"), "cal-a");
    const item = (await app.store.listOutbox())[0]!;
    await app.store.discardItem(Number(item.id));
    expect(rows(memory, "account-a", "events")).toEqual([]);
    expect(rows(memory, "account-a", "outbox")).toEqual([]);
  });
});
