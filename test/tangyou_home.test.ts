import { afterEach, describe, expect, it, vi } from "vitest";
import { JSDOM } from "jsdom";
import ejs from "ejs";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Exercise the shipped template and scripts together, including its real
// partials. fileURLToPath also keeps these reads correct on Windows drives.
const templatePath = fileURLToPath(new URL("../src/views/app/tangyou-home.ejs", import.meta.url));
const template = readFileSync(templatePath, "utf8");
const dateSource = readFileSync(fileURLToPath(new URL("../src/public/tangyou-dates.js", import.meta.url)), "utf8");
const homeSource = readFileSync(fileURLToPath(new URL("../src/public/tangyou-home.js", import.meta.url)), "utf8");

type HomeEvent = {
  id: string; calendarId: string; startsAt: string; endsAt: string;
  summary: string; location?: string; allDay?: boolean; deletedAt?: string;
};
type Payload = { calendars: Array<{ id: string; name: string }>; events: HomeEvent[] };
type ResponseLike = { ok: boolean; json: () => Promise<unknown> };
type FetchOptions = { credentials?: string; signal?: AbortSignal; cache?: string };
type FetchImpl = (url: string, options?: FetchOptions) => Promise<ResponseLike>;

const copy: Record<string, string> = {
  "ty.loading": "正在读取安排", "ty.loadError": "暂时无法读取安排，请重试", "ty.retry": "重试",
  "ty.emptyTitle": "这一天还没有安排", "ty.emptyDescription": "添加一项自己的计划",
  "ty.noCalendars": "先建立一本自己的日历", "ty.createCalendar": "创建日历",
  "ty.items": "{count} 项安排", "ty.allDay": "全天", "ty.continues": "持续中",
  "ty.untitled": "未命名安排", "ty.openInCalendar": "在日历中查看",
};
const owned = [{ id: "owned", name: "我的日历" }];
const empty = (): Payload => ({ calendars: owned, events: [] });
const response = (payload: unknown, ok = true): ResponseLike => ({ ok, json: async () => payload });
const local = (date: string, time: string) => new Date(date + "T" + time + ":00").toISOString();
const event = (id: string, date: string, extra: Partial<HomeEvent> = {}): HomeEvent => ({
  id, calendarId: "owned", summary: id,
  startsAt: local(date, "09:00"), endsAt: local(date, "10:00"), ...extra,
});
const pages: JSDOM[] = [];
afterEach(() => { for (const page of pages.splice(0)) page.window.close(); });

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function mount(options: { date?: string | null; canCreate?: boolean; fetch?: FetchImpl; now?: () => number } = {}) {
  const markup = ejs.render(template, {
    t: (key: string) => copy[key] || key,
    homeStrings: copy,
    canCreatePlan: options.canCreate ?? true,
    currentLocale: "zh-CN",
    jsonForScript: (value: unknown) => JSON.stringify(value).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026"),
  }, { filename: templatePath });
  const page = new JSDOM("<!doctype html><html><body>" + markup + "</body></html>", {
    url: "https://calendar.test/app/home" + (options.date === null ? "" : "?date=" + (options.date || "2026-11-27")),
    runScripts: "outside-only", pretendToBeVisual: true,
  });
  pages.push(page);
  const fetch = vi.fn<FetchImpl>(options.fetch || (async () => response(empty())));
  Object.defineProperty(page.window, "fetch", { value: fetch });
  if (options.now) {
    const NativeDate = page.window.Date;
    const now = options.now;
    class ClockDate extends NativeDate {
      constructor(value?: string | number) { super(value === undefined ? now() : value); }
      static override now() { return now(); }
    }
    Object.defineProperty(page.window, "Date", { value: ClockDate });
  }
  page.window.eval(dateSource);
  page.window.eval(homeSource);
  const document = page.window.document;
  const get = (id: string) => document.getElementById(id)!;
  const click = (id: string) => get(id).click();
  const select = (date: string) => document.querySelector<HTMLButtonElement>(`[data-date="${date}"]`)!.click();
  const ready = () => vi.waitFor(() => expect(get("tangyou-home").getAttribute("aria-busy")).toBe("false"));
  const links = () => Array.from(document.querySelectorAll<HTMLAnchorElement>("[data-ty-new]"));
  return { page, document, fetch, get, click, select, ready, links };
}

describe("home reads real event data", () => {
  it("counts occurrences and multi-day events correctly, renders user text safely, and changes days without fetching again", async () => {
    const unsafeTitle = '<img src=x onerror="alert(1)">我的安排';
    const unsafePlace = '<svg onload="alert(1)">门诊地点';
    const recurringFriday = event("series", "2026-11-27", { summary: unsafeTitle, location: unsafePlace });
    const payload: Payload = {
      calendars: [{ id: "owned", name: "<b>个人日历</b>" }],
      events: [
        recurringFriday, { ...recurringFriday }, event("series", "2026-11-25"),
        event("all", "2026-11-27", { allDay: true, startsAt: "2026-11-27T00:00:00Z", endsAt: "2026-11-28T00:00:00Z" }),
        event("multi", "2026-11-23", { allDay: true, startsAt: "2026-11-23T00:00:00Z", endsAt: "2026-11-30T00:00:00Z" }),
        event("deleted", "2026-11-27", { deletedAt: "2026-11-27T12:00:00Z" }),
      ],
    };
    const app = mount({ fetch: async () => response(payload) });
    await app.ready();
    expect(app.get("ty-selected-total").textContent).toBe("3");
    expect(app.get("ty-week-total").textContent).toBe("4");
    expect(app.get("ty-day-count").textContent).toBe("3 项安排");
    expect(app.get("ty-event-list").children).toHaveLength(3);
    expect(app.get("ty-event-list").textContent).toContain(unsafeTitle);
    expect(app.get("ty-event-list").textContent).toContain(unsafePlace);
    expect(app.get("ty-event-list").textContent).toContain("<b>个人日历</b>");
    expect(app.get("ty-event-list").querySelector("img,svg,script,b")).toBeNull();
    expect(app.get("ty-event-list").querySelectorAll(".ty-event-time")[1]!.textContent).toBe("全天");
    expect(app.get("ty-agenda-status").hidden).toBe(true);
    expect(app.document.querySelectorAll("[aria-pressed=true]")).toHaveLength(1);

    for (const link of Array.from(app.get("ty-event-list").querySelectorAll("a"))) {
      expect(link.getAttribute("href")).toBe("/app?date=2026-11-27");
    }
    expect(app.get("ty-calendar-link").getAttribute("href")).toBe("/app?date=2026-11-27");
    for (const link of app.links()) expect(link.getAttribute("href")).toBe("/app?date=2026-11-27&new=1");

    app.select("2026-11-25");
    expect(app.get("ty-selected-total").textContent).toBe("2");
    expect(app.get("ty-week-total").textContent).toBe("4");
    expect(app.fetch).toHaveBeenCalledTimes(1);
    expect(app.document.activeElement?.getAttribute("data-date")).toBe("2026-11-25");
    expect(app.get("ty-calendar-link").getAttribute("href")).toBe("/app?date=2026-11-25");
    for (const link of app.links()) expect(link.getAttribute("href")).toBe("/app?date=2026-11-25&new=1");
  });

  it("shows zero only after a successful empty response", async () => {
    const pending = deferred<ResponseLike>();
    const app = mount({ fetch: () => pending.promise });
    expect(app.get("ty-selected-total").textContent).toBe("—");
    expect(app.get("ty-week-total").textContent).toBe("—");
    expect(app.get("ty-agenda-status").textContent).toContain(copy["ty.loading"]);
    expect(app.get("ty-retry").hidden).toBe(true);
    pending.resolve(response(empty()));
    await app.ready();
    expect(app.get("ty-selected-total").textContent).toBe("0");
    expect(app.get("ty-week-total").textContent).toBe("0");
    expect(app.get("ty-agenda-status").textContent).toContain(copy["ty.emptyTitle"]);
    expect(app.get("ty-agenda-status").textContent).toContain(copy["ty.emptyDescription"]);
    expect(app.get("ty-event-list").children).toHaveLength(0);
  });

  it.each(["empty", "shared"])("directs an account with no owned calendar to create one, including %s visible calendars", async kind => {
    const payload: Payload = kind === "shared"
      ? { calendars: [{ id: "shared", name: "家人共享" }], events: [event("readable", "2026-11-27", { calendarId: "shared" })] }
      : { calendars: [], events: [] };
    const app = mount({ canCreate: false, fetch: async () => response(payload) });
    await app.ready();
    for (const link of app.links()) {
      expect(link.getAttribute("href")).toBe("/app/calendars");
      expect(link.textContent).toBe(copy["ty.createCalendar"]);
    }
    if (kind === "shared") {
      expect(app.get("ty-selected-total").textContent).toBe("1");
      expect(app.get("ty-event-list").textContent).toContain("家人共享");
    } else {
      expect(app.get("ty-agenda-status").textContent).toContain(copy["ty.noCalendars"]);
      expect(app.get("ty-agenda-status").querySelector("a")!.getAttribute("href")).toBe("/app/calendars");
    }
  });
});

describe("home loading failures and navigation", () => {
  it.each(["network", "http", "shape"])("keeps unavailable counts distinct from empty data after %s failure and supports retry", async kind => {
    const fetch: FetchImpl = kind === "network"
      ? async () => { throw new Error("offline"); }
      : async () => kind === "http" ? response({}, false) : response({ events: [] });
    const app = mount({ fetch });
    await app.ready();
    expect(app.get("ty-selected-total").textContent).toBe("—");
    expect(app.get("ty-week-total").textContent).toBe("—");
    expect(app.get("ty-day-count").textContent).toBe("—");
    expect(app.get("ty-agenda-status").textContent).toBe(copy["ty.loadError"]);
    expect(app.get("ty-agenda-status").textContent).not.toContain(copy["ty.emptyTitle"]);
    expect(app.get("ty-retry").hidden).toBe(false);

    app.fetch.mockResolvedValueOnce(response({ calendars: owned, events: [event("retried", "2026-11-27")] }));
    app.click("ty-retry");
    await app.ready();
    expect(app.get("ty-selected-total").textContent).toBe("1");
    expect(app.get("ty-week-total").textContent).toBe("1");
    expect(app.get("ty-retry").hidden).toBe(true);
    expect(app.get("ty-agenda-status").hidden).toBe(true);
    expect(app.fetch).toHaveBeenCalledTimes(2);
    expect(app.fetch.mock.calls[0]![1]?.credentials).toBe("same-origin");
    expect(app.fetch.mock.calls[0]![1]?.cache).toBe("no-store");
  });

  it("changes week, requests the padded date window, and ignores an older response that arrives last", async () => {
    const first = deferred<ResponseLike>();
    const second = deferred<ResponseLike>();
    const app = mount({ fetch: () => first.promise });
    app.fetch.mockImplementationOnce(() => second.promise);
    app.click("ty-next-week");
    expect(app.fetch).toHaveBeenCalledTimes(2);
    expect(app.fetch.mock.calls[0]![1]?.signal?.aborted).toBe(true);
    const url = new URL(app.fetch.mock.calls[1]![0], "https://calendar.test");
    expect(url.pathname).toBe("/api/events");
    expect(url.searchParams.get("from")).toBe(local("2026-11-29", "00:00"));
    expect(url.searchParams.get("to")).toBe(local("2026-12-08", "00:00"));
    expect(app.get("ty-selected-total").textContent).toBe("—");
    expect(app.get("ty-calendar-link").getAttribute("href")).toBe("/app?date=2026-12-04");
    second.resolve(response({ calendars: owned, events: [event("new-week", "2026-12-04")] }));
    await app.ready();
    expect(app.get("ty-selected-total").textContent).toBe("1");
    first.resolve(response({ calendars: owned, events: [event("old-week-a", "2026-11-27"), event("old-week-b", "2026-11-27")] }));
    await first.promise;
    await Promise.resolve();
    await Promise.resolve();
    expect(app.get("ty-week-total").textContent).toBe("1");
    expect(app.get("ty-event-list").textContent).toContain("new-week");
    expect(app.get("ty-event-list").textContent).not.toContain("old-week");
    expect(app.get("ty-calendar-link").getAttribute("href")).toBe("/app?date=2026-12-04");
    expect(app.document.querySelector('[aria-pressed="true"]')!.getAttribute("data-date")).toBe("2026-12-04");
  });

  it("revalidates on back-forward cache restore, including clearing previously successful counts on a failed refresh", async () => {
    const app = mount();
    await app.ready();
    app.page.window.dispatchEvent(new app.page.window.PageTransitionEvent("pageshow", { persisted: false }));
    expect(app.fetch).toHaveBeenCalledTimes(1);
    app.fetch.mockResolvedValueOnce(response({ calendars: owned, events: [event("saved-on-calendar", "2026-11-27")] }));
    app.page.window.dispatchEvent(new app.page.window.PageTransitionEvent("pageshow", { persisted: true }));
    await vi.waitFor(() => expect(app.fetch).toHaveBeenCalledTimes(2));
    await app.ready();
    expect(app.fetch).toHaveBeenCalledTimes(2);
    expect(app.get("ty-selected-total").textContent).toBe("1");
    expect(app.get("ty-event-list").textContent).toContain("saved-on-calendar");

    app.fetch.mockRejectedValueOnce(new Error("connection lost"));
    app.page.window.dispatchEvent(new app.page.window.PageTransitionEvent("pageshow", { persisted: true }));
    await vi.waitFor(() => expect(app.fetch).toHaveBeenCalledTimes(3));
    await app.ready();
    expect(app.get("ty-selected-total").textContent).toBe("—");
    expect(app.get("ty-week-total").textContent).toBe("—");
    expect(app.get("ty-event-list").children).toHaveLength(0);
    expect(app.get("ty-agenda-status").textContent).toBe(copy["ty.loadError"]);
  });
});

describe("home foreground and reconnect recovery", () => {
  it("coalesces unlock signals, refreshes the agenda and preserves the selected date and keyboard focus", async () => {
    const app = mount();
    await app.ready();
    app.select("2026-11-25");
    app.fetch.mockResolvedValueOnce(response({ calendars: owned, events: [event("changed-elsewhere", "2026-11-25")] }));
    app.document.dispatchEvent(new app.page.window.Event("visibilitychange"));
    app.page.window.dispatchEvent(new app.page.window.Event("focus"));
    app.page.window.dispatchEvent(new app.page.window.Event("online"));
    await vi.waitFor(() => expect(app.fetch).toHaveBeenCalledTimes(2));
    await app.ready();
    expect(app.get("ty-event-list").textContent).toContain("changed-elsewhere");
    expect(app.get("ty-calendar-link").getAttribute("href")).toBe("/app?date=2026-11-25");
    expect(app.document.activeElement?.getAttribute("data-date")).toBe("2026-11-25");
  });

  it("recovers after a failed request when connectivity returns", async () => {
    const app = mount({ fetch: async () => { throw new Error("offline"); } });
    await app.ready();
    expect(app.get("ty-retry").hidden).toBe(false);
    app.fetch.mockResolvedValueOnce(response({ calendars: owned, events: [event("back-online", "2026-11-27")] }));
    app.page.window.dispatchEvent(new app.page.window.Event("online"));
    await vi.waitFor(() => expect(app.fetch).toHaveBeenCalledTimes(2));
    await app.ready();
    expect(app.get("ty-event-list").textContent).toContain("back-online");
    expect(app.get("ty-retry").hidden).toBe(true);
  });

  it("queues one fresh request after an active request without cancelling it", async () => {
    const first = deferred<ResponseLike>();
    const app = mount({ fetch: () => first.promise });
    app.page.window.dispatchEvent(new app.page.window.Event("online"));
    app.document.dispatchEvent(new app.page.window.Event("visibilitychange"));
    expect(app.fetch).toHaveBeenCalledTimes(1);
    expect(app.fetch.mock.calls[0]![1]?.signal?.aborted).toBe(false);
    app.fetch.mockResolvedValueOnce(response({ calendars: owned, events: [event("new-after-resume", "2026-11-27")] }));
    first.resolve(response(empty()));
    await vi.waitFor(() => expect(app.fetch).toHaveBeenCalledTimes(2));
    await app.ready();
    expect(app.get("ty-event-list").textContent).toContain("new-after-resume");
  });

  it("waits until the document is visible before recovering a background network signal", async () => {
    const app = mount();
    await app.ready();
    Object.defineProperty(app.document, "hidden", { value: true, configurable: true });
    app.page.window.dispatchEvent(new app.page.window.Event("online"));
    await new Promise(resolve => setTimeout(resolve, 75));
    expect(app.fetch).toHaveBeenCalledTimes(1);
    Object.defineProperty(app.document, "hidden", { value: false, configurable: true });
    app.document.dispatchEvent(new app.page.window.Event("visibilitychange"));
    await vi.waitFor(() => expect(app.fetch).toHaveBeenCalledTimes(2));
    await app.ready();
  });

  it("follows today across midnight on the default view, including a new week", async () => {
    let now = new Date("2026-11-29T23:58:00").getTime();
    const app = mount({ date: null, now: () => now });
    await app.ready();
    expect(app.get("ty-calendar-link").getAttribute("href")).toBe("/app?date=2026-11-29");
    app.get("ty-next-week").focus();
    now = new Date("2026-11-30T00:02:00").getTime();
    app.document.dispatchEvent(new app.page.window.Event("visibilitychange"));
    await vi.waitFor(() => expect(app.fetch).toHaveBeenCalledTimes(2));
    await app.ready();
    expect(app.get("ty-calendar-link").getAttribute("href")).toBe("/app?date=2026-11-30");
    expect(app.document.querySelector('[aria-current="date"]')?.getAttribute("data-date")).toBe("2026-11-30");
    expect(app.document.activeElement?.id).toBe("ty-next-week");
    const url = new URL(app.fetch.mock.calls[1]![0], "https://calendar.test");
    expect(url.searchParams.get("from")).toBe(local("2026-11-29", "00:00"));
  });

  it("keeps a deliberately selected old date after midnight and resumes following today only on request", async () => {
    let now = new Date("2026-11-27T23:58:00").getTime();
    const app = mount({ date: null, now: () => now });
    await app.ready();
    app.select("2026-11-25");
    now = new Date("2026-11-28T00:02:00").getTime();
    app.document.dispatchEvent(new app.page.window.Event("visibilitychange"));
    await vi.waitFor(() => expect(app.fetch).toHaveBeenCalledTimes(2));
    await app.ready();
    expect(app.get("ty-calendar-link").getAttribute("href")).toBe("/app?date=2026-11-25");
    expect(app.document.querySelector('[aria-current="date"]')?.getAttribute("data-date")).toBe("2026-11-28");
    app.click("ty-today");
    expect(app.get("ty-calendar-link").getAttribute("href")).toBe("/app?date=2026-11-28");
    now = new Date("2026-11-29T00:02:00").getTime();
    app.page.window.dispatchEvent(new app.page.window.Event("focus"));
    await vi.waitFor(() => expect(app.fetch).toHaveBeenCalledTimes(3));
    await app.ready();
    expect(app.get("ty-calendar-link").getAttribute("href")).toBe("/app?date=2026-11-29");
  });
});
