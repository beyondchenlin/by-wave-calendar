import { afterEach, describe, expect, it, vi } from "vitest";
import { JSDOM } from "jsdom";
import ejs from "ejs";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parse as parseCss, type AtRule, type Rule } from "postcss";
import { zhCN } from "../src/lib/i18n/locales/zh-CN.js";

// Exercise the shipped template and scripts together, including its real
// partials. fileURLToPath also keeps these reads correct on Windows drives.
const templatePath = fileURLToPath(new URL("../src/views/app/tangyou-home.ejs", import.meta.url));
const template = readFileSync(templatePath, "utf8");
const dateSource = readFileSync(fileURLToPath(new URL("../src/public/tangyou-dates.js", import.meta.url)), "utf8");
const homeSource = readFileSync(fileURLToPath(new URL("../src/public/tangyou-home.js", import.meta.url)), "utf8");
const readingSource = readFileSync(fileURLToPath(new URL("../src/public/reading-preferences.js", import.meta.url)), "utf8");
const headerPath = fileURLToPath(new URL("../src/views/partials/tangyou-header.ejs", import.meta.url));
const headerTemplate = readFileSync(headerPath, "utf8");

type HomeEvent = {
  id: string; calendarId: string; startsAt: string; endsAt: string;
  summary: string; location?: string; allDay?: boolean; deletedAt?: string;
};
type Payload = { calendars: Array<{ id: string; name: string; color?: string }>; events: HomeEvent[] };
type ResponseLike = { ok: boolean; json: () => Promise<unknown> };
type FetchOptions = { credentials?: string; signal?: AbortSignal; cache?: string };
type FetchImpl = (url: string, options?: FetchOptions) => Promise<ResponseLike>;

const copy: Record<string, string> = {
  ...Object.fromEntries(Object.entries(zhCN).filter((entry): entry is [string, string] => typeof entry[1] === "string")),
  "ty.loading": "正在读取安排", "ty.loadError": "暂时无法读取安排，请重试", "ty.retry": "重试",
  "ty.emptyTitle": "这一天还没有安排", "ty.emptyDescription": "添加一项自己的计划",
  "ty.noCalendars": "先建立一本自己的日历", "ty.createCalendar": "创建日历",
  "ty.items": "{count} 项", "ty.allDay": "全天", "ty.continues": "持续中",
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

type MountOptions = {
  date?: string | null; canCreate?: boolean; ownedIds?: string[];
  fetch?: FetchImpl; nextFetch?: FetchImpl; monthFetch?: FetchImpl; now?: () => number;
  withReading?: boolean; blockedStorage?: boolean; desktop?: boolean; withMain?: boolean;
};

function mount(options: MountOptions = {}) {
  const locals = {
    t: (key: string) => copy[key] || key,
    homeStrings: copy,
    canCreatePlan: options.canCreate ?? true,
    ownedCalendarIds: options.ownedIds ?? (options.canCreate === false ? [] : ["owned"]),
    currentLocale: "zh-CN",
    tySection: "home",
    jsonForScript: (value: unknown) => JSON.stringify(value).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026"),
  };
  const homeMarkup = ejs.render(template, locals, { filename: templatePath });
  const markup = (options.withReading ? ejs.render(headerTemplate, locals, { filename: headerPath }) : "") +
    (options.withMain ? '<main id="test-home-main">' + homeMarkup + "</main>" : homeMarkup);
  const page = new JSDOM("<!doctype html><html><body>" + markup + "</body></html>", {
    url: "https://calendar.test/app/home" + (options.date === null ? "" : "?date=" + (options.date || "2026-11-27")),
    runScripts: "outside-only", pretendToBeVisual: true,
  });
  pages.push(page);
  const fetch = vi.fn<FetchImpl>(options.fetch || (async () => response(empty())));
  const nextFetch = vi.fn<FetchImpl>(options.nextFetch || (async () => response(empty())));
  const monthFetch = vi.fn<FetchImpl>(options.monthFetch || (async () => response(empty())));
  const allFetch = vi.fn<FetchImpl>((url, settings) => {
    const params = new URL(url, page.window.location.origin).searchParams;
    const span = Date.parse(params.get("to") || "") - Date.parse(params.get("from") || "");
    return span > 20 * 864e5 ? monthFetch(url, settings) : span > 10 * 864e5 ? nextFetch(url, settings) : fetch(url, settings);
  });
  Object.defineProperty(page.window, "fetch", { value: allFetch });
  let desktop = options.desktop ?? false;
  Object.defineProperty(page.window, "matchMedia", { value: (query: string) => ({
    matches: desktop && query.includes("min-width:56em"), media: query, onchange: null,
    addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true,
  }) });
  const setDesktop = (value: boolean) => {
    desktop = value;
    page.window.dispatchEvent(new page.window.Event("resize"));
  };
  const NativeDate = page.window.Date;
  const now = options.now || (() => new Date("2026-11-27T12:00:00").getTime());
  function ClockDate(...values: unknown[]) { return Reflect.construct(NativeDate, values.length ? values : [now()]); }
  ClockDate.prototype = NativeDate.prototype;
  Object.setPrototypeOf(ClockDate, NativeDate);
  Object.defineProperty(ClockDate, "now", { value: now });
  Object.defineProperty(page.window, "Date", { value: ClockDate });

  // Exercise the real timeout and tick callbacks without spending 15–60 seconds
  // in each test. Other timers retain their native ordering and cancellation.
  const timeoutCallbacks: Array<() => void> = [];
  const nativeSetTimeout = page.window.setTimeout.bind(page.window);
  page.window.setTimeout = (handler, timeout, ...args) => {
    if (timeout === 15000 && typeof handler === "function") timeoutCallbacks.push(() => handler(...args));
    return nativeSetTimeout(handler, timeout, ...args);
  };
  const intervalCallbacks: Array<() => void> = [];
  vi.spyOn(page.window, "setInterval").mockImplementation(handler => {
    if (typeof handler === "function") intervalCallbacks.push(() => handler());
    return intervalCallbacks.length;
  });
  const serviceWorker = new page.window.EventTarget();
  Object.defineProperty(page.window.navigator, "serviceWorker", { value: serviceWorker });
  if (options.blockedStorage) Object.defineProperty(page.window, "localStorage", { get() { throw new Error("Storage blocked"); } });
  page.window.eval(dateSource);
  if (options.withReading) {
    page.window.eval(readingSource);
    page.window.document.dispatchEvent(new page.window.Event("DOMContentLoaded"));
  }
  page.window.eval(homeSource);
  const document = page.window.document;
  const get = (id: string) => document.getElementById(id)!;
  const click = (id: string) => get(id).click();
  const dayButton = (date: string) => get("ty-week-days").querySelector<HTMLButtonElement>(`[data-date="${date}"]`)!;
  const select = (date: string) => dayButton(date).click();
  const ready = () => vi.waitFor(() => expect(get("tangyou-home").getAttribute("aria-busy")).toBe("false"));
  const links = () => Array.from(document.querySelectorAll<HTMLAnchorElement>("[data-ty-new]"));
  const press = (key: string, init: KeyboardEventInit = {}, target: EventTarget = document) => {
    const event = new page.window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(event);
    return event;
  };
  const tick = () => { expect(intervalCallbacks.length).toBeGreaterThan(0); intervalCallbacks.forEach(callback => callback()); };
  return { page, document, fetch, nextFetch, monthFetch, allFetch, setDesktop, get, click, dayButton, select, ready, links, press, tick, timeoutCallbacks, serviceWorker };
}

describe("home reads real event data", () => {
  it("counts occurrences and multi-day events correctly, renders user text safely, and changes days without fetching again", async () => {
    const unsafeTitle = '<img src=x onerror="alert(1)">我的安排';
    const unsafePlace = '<svg onload="alert(1)">门诊地点';
    const recurringFriday = event("series", "2026-11-27", { summary: unsafeTitle, location: unsafePlace });
    const payload: Payload = {
      calendars: [{ id: "owned", name: "<b>个人日历</b>" }, { id: "shared", name: "共享日历" }],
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
    expect(app.get("ty-day-count").textContent).toBe("3 项");
    expect(app.get("ty-event-list").children).toHaveLength(3);
    expect(app.get("ty-event-list").textContent).toContain(unsafeTitle);
    expect(app.get("ty-event-list").textContent).toContain(unsafePlace);
    expect(app.get("ty-event-list").textContent).toContain("<b>个人日历</b>");
    expect(app.get("ty-event-list").querySelector("img,svg,script,b")).toBeNull();
    expect(app.get("ty-event-list").querySelectorAll(".ty-event-time")[1]!.textContent).toBe("全天");
    expect(app.get("ty-agenda-status").hidden).toBe(true);
    expect(app.get("ty-week-days").querySelectorAll("[aria-pressed=true]")).toHaveLength(1);

    for (const link of Array.from(app.get("ty-event-list").querySelectorAll("a"))) {
      const href = new URL(link.href);
      expect(href.pathname).toBe("/app");
      expect(href.searchParams.get("date")).toBe("2026-11-27");
      expect(href.searchParams.get("cal")).toBe("owned");
      const original = payload.events.find(value => value.id === href.searchParams.get("event") && new Date(value.startsAt).toISOString() === href.searchParams.get("occurrenceStart"));
      expect(original).toBeDefined();
      expect(href.searchParams.get("occurrenceEnd")).toBe(new Date(original!.endsAt).toISOString());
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
      expect(link.getAttribute("aria-label") || link.querySelector("[data-ty-new-label]")?.textContent).toBe(copy["ty.createCalendar"]);
    }
    if (kind === "shared") {
      expect(app.get("ty-selected-total").textContent).toBe("1");
      expect(app.get("ty-event-list").textContent).toContain("家人共享");
    } else {
      expect(app.get("ty-agenda-status").textContent).toContain(copy["ty.noCalendars"]);
      expect(app.get("ty-empty-add").getAttribute("href")).toBe("/app/calendars");
      expect(app.get("ty-empty-add").hidden).toBe(false);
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
    expect(app.dayButton("2026-11-27").classList.contains("is-empty-day")).toBe(false);

    app.fetch.mockResolvedValueOnce(response({ calendars: owned, events: [event("retried", "2026-11-27")] }));
    app.click("ty-retry");
    await app.ready();
    expect(app.get("ty-selected-total").textContent).toBe("1");
    expect(app.get("ty-week-total").textContent).toBe("1");
    expect(app.get("ty-retry").hidden).toBe(true);
    expect(app.get("ty-agenda-status").hidden).toBe(true);
    expect(app.dayButton("2026-11-27").classList.contains("is-empty-day")).toBe(false);
    expect(app.dayButton("2026-11-26").classList.contains("is-empty-day")).toBe(true);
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
    expect(app.get("ty-week-days").querySelector('[aria-pressed="true"]')!.getAttribute("data-date")).toBe("2026-12-04");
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
describe("home next plan and time states", () => {
  it("prefers an ongoing plan to future plans and counts only today's unended plans", async () => {
    const ongoing = event("ongoing", "2026-11-27", { startsAt: local("2026-11-27", "11:30"), endsAt: local("2026-11-27", "12:30"), location: "门诊三楼" });
    const future = event("future", "2026-11-27", { startsAt: local("2026-11-27", "12:20"), endsAt: local("2026-11-27", "13:20") });
    const payload = { calendars: owned, events: [future, event("ended", "2026-11-27"), ongoing] };
    const app = mount({ fetch: async () => response(payload), nextFetch: async () => response(payload) });
    await app.ready();
    expect(app.get("ty-next-title").textContent).toBe("ongoing");
    expect(app.get("ty-next-countdown").textContent).toBe(copy["ty.inProgress"]);
    expect(app.get("ty-next-time").textContent).toBe("11:30");
    expect(app.get("ty-next-note").textContent).toBe("门诊三楼");
    expect(app.get("ty-home-heading").textContent).toBe("今天还有 2 项安排");
    expect(app.get("ty-event-list").querySelectorAll(".is-ongoing")).toHaveLength(1);
    expect(app.get("ty-event-list").querySelectorAll(".is-ended")).toHaveLength(1);
    expect(app.get("ty-event-list").querySelector(".is-ongoing .ty-event-state")?.textContent).toBe(copy["ty.inProgress"]);
    expect(app.get("ty-next-day").hidden).toBe(true);
    expect(app.document.querySelector('input[type="checkbox"], [role="progressbar"]')).toBeNull();
  });

  it.each([
    ["2026-11-27", "12:20", "还有 20 分钟"],
    ["2026-11-27", "14:10", "还有 2 小时 10 分"],
    ["2026-11-28", "09:00", "明天"],
    ["2026-11-29", "09:00", "后天"],
    ["2026-12-01", "09:00", "12月1日"],
  ])("chooses the earliest future plan on %s at %s and shows %s", async (date, time, expected) => {
    const first = event("first-future", date, { startsAt: local(date, time), endsAt: local(date, "23:00") });
    const later = event("later-future", "2026-12-05");
    const app = mount({ nextFetch: async () => response({ calendars: owned, events: [later, first, event("past", "2026-11-27")] }) });
    await app.ready();
    expect(app.get("ty-next-title").textContent).toBe("first-future");
    expect(app.get("ty-next-countdown").textContent).toContain(expected);
    expect(app.get("ty-next-note").textContent).toBe("我的日历");
    const href = new URL((app.get("ty-next-open") as HTMLAnchorElement).href);
    expect(href.searchParams.get("date")).toBe(date);
    expect(href.searchParams.get("event")).toBe("first-future");
    expect(href.searchParams.get("cal")).toBe("owned");
    expect(app.get("ty-next-day").hidden).toBe(date === "2026-11-27");
    if (date !== "2026-11-27") {
      app.click("ty-next-day");
      await app.ready();
      expect(app.get("ty-calendar-link").getAttribute("href")).toBe("/app?date=" + date);
    }
  });

  it("keeps an ongoing cross-day plan visible on the following day", async () => {
    const crossing = event("overnight", "2026-11-26", { startsAt: local("2026-11-26", "22:00"), endsAt: local("2026-11-27", "13:00") });
    const payload = { calendars: owned, events: [crossing, event("tomorrow", "2026-11-28")] };
    const app = mount({ fetch: async () => response(payload), nextFetch: async () => response(payload) });
    await app.ready();
    expect(app.get("ty-next-title").textContent).toBe("overnight");
    expect(app.get("ty-next-countdown").textContent).toBe(copy["ty.inProgress"]);
    expect(app.get("ty-event-list").querySelector(".ty-event-time")?.textContent).toBe(copy["ty.continues"]);
    expect(app.get("ty-next-open").getAttribute("href")).toContain("date=2026-11-27");
    expect(app.get("ty-selected-total").textContent).toBe("1");
  });

  it("uses civil-day all-day bounds for the next plan and today's status", async () => {
    const allDay = event("all-day", "2026-11-27", { allDay: true, startsAt: "2026-11-27T00:00:00Z", endsAt: "2026-11-28T00:00:00Z" });
    const payload = { calendars: owned, events: [allDay] };
    const app = mount({ fetch: async () => response(payload), nextFetch: async () => response(payload) });
    await app.ready();
    expect(app.get("ty-next-time").textContent).toBe(copy["ty.allDay"]);
    expect(app.get("ty-next-countdown").textContent).toBe(copy["ty.inProgress"]);
    expect(app.get("ty-home-heading").textContent).toBe("今天还有 1 项安排");
  });

  it.each(["empty", "ended"])("shows a true empty next card after successful %s data", async kind => {
    const app = mount({ nextFetch: async () => response({ calendars: owned, events: kind === "ended" ? [event("past", "2026-11-27")] : [] }) });
    await app.ready();
    expect(app.get("ty-next-card").classList.contains("is-empty")).toBe(true);
    expect(app.get("ty-next-content").hidden).toBe(true);
    expect(app.get("ty-next-countdown").hidden).toBe(true);
    expect(app.get("ty-next-status").textContent).toBe(copy["ty.nextEmptyRange"]);
    expect(app.get("ty-home-heading").textContent).toBe(copy[kind === "ended" ? "ty.todayEnded" : "ty.todayEmpty"]);
  });

  it("looks 14 civil days ahead independently of the selected week", async () => {
    const app = mount({ nextFetch: async () => response({ calendars: owned, events: [event("outside-week", "2026-12-07")] }) });
    await app.ready();
    const url = new URL(app.nextFetch.mock.calls[0]![0], "https://calendar.test");
    expect(url.pathname).toBe("/api/events");
    expect(url.searchParams.get("from")).toBe(local("2026-11-27", "00:00"));
    expect(url.searchParams.get("to")).toBe(local("2026-12-11", "00:00"));
    expect(app.nextFetch.mock.calls[0]![1]?.credentials).toBe("same-origin");
    expect(app.nextFetch.mock.calls[0]![1]?.cache).toBe("no-store");
    expect(app.get("ty-next-title").textContent).toBe("outside-week");
    expect(app.get("ty-selected-total").textContent).toBe("0");
    expect(app.get("ty-week-total").textContent).toBe("0");
    app.click("ty-next-week");
    await app.ready();
    expect(app.fetch).toHaveBeenCalledTimes(2);
    expect(app.nextFetch).toHaveBeenCalledTimes(1);
    expect(app.get("ty-next-title").textContent).toBe("outside-week");
  });

  it("times out the next request independently and never applies its late result", async () => {
    const pending = deferred<ResponseLike>();
    const app = mount({ nextFetch: () => pending.promise });
    await vi.waitFor(() => expect(app.get("ty-selected-total").textContent).toBe("0"));
    expect(app.get("tangyou-home").getAttribute("aria-busy")).toBe("true");
    expect(app.get("ty-next-status").textContent).toBe(copy["ty.loading"]);
    expect(app.timeoutCallbacks).toHaveLength(2);
    app.timeoutCallbacks[1]!();
    await app.ready();
    expect(app.nextFetch.mock.calls[0]![1]?.signal?.aborted).toBe(true);
    expect(app.get("ty-next-status").textContent).toBe(copy["ty.nextLoadError"]);
    expect(app.get("ty-next-retry").hidden).toBe(false);
    expect(app.get("ty-selected-total").textContent).toBe("0");
    pending.resolve(response({ calendars: owned, events: [event("too-late", "2026-11-28")] }));
    await pending.promise;
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(app.get("ty-next-content").hidden).toBe(true);
    expect(app.get("ty-next-status").textContent).toBe(copy["ty.nextLoadError"]);
  });

  it("cancels an older next request and ignores its late success after a fresh retry", async () => {
    const old = deferred<ResponseLike>();
    const app = mount({ nextFetch: () => old.promise });
    app.nextFetch.mockResolvedValueOnce(response({ calendars: owned, events: [event("fresh-next", "2026-11-28")] }));
    app.click("ty-next-retry");
    await app.ready();
    expect(app.nextFetch).toHaveBeenCalledTimes(2);
    expect(app.nextFetch.mock.calls[0]![1]?.signal?.aborted).toBe(true);
    expect(app.get("ty-next-title").textContent).toBe("fresh-next");
    old.resolve(response({ calendars: owned, events: [event("stale-next", "2026-11-27", { startsAt: local("2026-11-27", "11:00"), endsAt: local("2026-11-27", "13:00") })] }));
    await old.promise;
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(app.get("ty-next-title").textContent).toBe("fresh-next");
    expect(app.get("ty-next-retry").hidden).toBe(true);
  });

  it("times out the week while preserving a successful next card and unavailable counts", async () => {
    const app = mount({ fetch: () => new Promise(() => {}), nextFetch: async () => response({ calendars: owned, events: [event("next-ok", "2026-11-28")] }) });
    await vi.waitFor(() => expect(app.get("ty-next-title").textContent).toBe("next-ok"));
    app.timeoutCallbacks[0]!();
    await app.ready();
    expect(app.fetch.mock.calls[0]![1]?.signal?.aborted).toBe(true);
    expect(app.get("ty-selected-total").textContent).toBe("—");
    expect(app.get("ty-week-total").textContent).toBe("—");
    expect(app.get("ty-retry").hidden).toBe(false);
    expect(app.get("ty-next-title").textContent).toBe("next-ok");
  });
});

describe("home week board, month and access boundaries", () => {
  it("keeps today and the selected day independently identifiable", async () => {
    const app = mount();
    await app.ready();
    expect(app.dayButton("2026-11-27").getAttribute("aria-current")).toBe("date");
    expect(app.dayButton("2026-11-27").getAttribute("aria-pressed")).toBe("true");
    expect(app.dayButton("2026-11-27").querySelector(".ty-weekday-full")?.textContent).toBe(copy["ty.today"]);
    expect(app.dayButton("2026-11-27").querySelector(".ty-weekday-narrow")?.textContent).toBe(copy["ty.today"]);
    expect(app.get("ty-today").hidden).toBe(true);
    app.select("2026-11-25");
    expect(app.dayButton("2026-11-27").getAttribute("aria-current")).toBe("date");
    expect(app.dayButton("2026-11-27").getAttribute("aria-pressed")).toBe("false");
    expect(app.dayButton("2026-11-25").hasAttribute("aria-current")).toBe(false);
    expect(app.dayButton("2026-11-25").getAttribute("aria-pressed")).toBe("true");
    expect(app.get("ty-today").hidden).toBe(false);
    expect(app.dayButton("2026-11-27").getAttribute("aria-label")).toContain("11月27日");
    expect(app.dayButton("2026-11-27").getAttribute("aria-label")).toContain("周五");
    expect(app.dayButton("2026-11-27").getAttribute("aria-label")).toContain("今天，0 项");
  });

  it("shows daily counts for repeated, all-day and cross-midnight plans without counting midnight twice", async () => {
    const crossing = event("crossing", "2026-11-26", { startsAt: local("2026-11-26", "23:00"), endsAt: local("2026-11-28", "00:00") });
    const payload = { calendars: owned, events: [
      crossing, { ...crossing },
      event("midnight-end", "2026-11-26", { startsAt: local("2026-11-26", "22:00"), endsAt: local("2026-11-27", "00:00") }),
      event("all", "2026-11-27", { allDay: true, startsAt: "2026-11-27T00:00:00Z", endsAt: "2026-11-28T00:00:00Z" }),
      event("repeat", "2026-11-25"), event("repeat", "2026-11-27"),
    ] };
    const app = mount({ fetch: async () => response(payload) });
    await app.ready();
    expect(app.get("ty-week-total").textContent).toBe("5");
    expect(app.get("ty-selected-total").textContent).toBe("3");
    expect(app.dayButton("2026-11-25").querySelector(".ty-day-count")?.textContent).toBe("1 项");
    expect(app.dayButton("2026-11-26").querySelector(".ty-day-count")?.textContent).toBe("2 项");
    expect(app.dayButton("2026-11-27").querySelector(".ty-day-count")?.textContent).toBe("3 项");
    expect(app.dayButton("2026-11-28").querySelector(".ty-day-count")?.textContent).toBe("");
    expect(app.dayButton("2026-11-28").getAttribute("aria-label")).toContain("0 项");
    expect(app.dayButton("2026-11-28").classList.contains("is-empty-day")).toBe(true);
    expect(app.dayButton("2026-11-27").classList.contains("is-empty-day")).toBe(false);
    app.select("2026-11-28");
    expect(app.get("ty-selected-total").textContent).toBe("0");
  });

  it("limits each board column to four plans and keeps their full titles in text nodes", async () => {
    const events = Array.from({ length: 6 }, (_, i) => event("long-plan-" + i, "2026-11-27", { summary: "早餐后两小时复诊安排的完整名称 " + i }));
    const app = mount({ fetch: async () => response({ calendars: owned, events }) });
    await app.ready();
    const day = app.dayButton("2026-11-27");
    expect(day.querySelectorAll(".ty-board-event")).toHaveLength(4);
    expect(day.querySelector(".ty-board-more")?.textContent).toBe("还有 2 项");
    expect(day.querySelector(".ty-board-event-time")?.textContent).toBe("09:00");
    expect(day.querySelector(".ty-board-event-title")?.textContent).toBe("早餐后两小时复诊安排的完整名称 0");
    expect(app.dayButton("2026-11-26").querySelector(".ty-board-events")?.childElementCount).toBe(0);
    expect(app.dayButton("2026-11-26").getAttribute("aria-label")).toContain("0 项");
    expect(app.get("ty-event-list").children).toHaveLength(6);
  });

  it("encodes event and calendar identifiers and never offers editing for a shared calendar", async () => {
    const ownId = 'owned/&"=<calendar>';
    const ownEvent = event('event/&"=<img>', "2026-11-27", { calendarId: ownId });
    const sharedEvent = event("shared-event", "2026-11-27", { calendarId: "shared", startsAt: local("2026-11-27", "13:00"), endsAt: local("2026-11-27", "14:00") });
    const payload = { calendars: [{ id: ownId, name: "我的日历" }, { id: "shared", name: "只读共享" }], events: [ownEvent, sharedEvent] };
    const app = mount({ ownedIds: [ownId], fetch: async () => response(payload), nextFetch: async () => response(payload) });
    await app.ready();
    const links = Array.from(app.get("ty-event-list").querySelectorAll<HTMLAnchorElement>("a"));
    const ownUrl = new URL(links[0]!.href);
    expect(ownUrl.searchParams.get("event")).toBe(ownEvent.id);
    expect(ownUrl.searchParams.get("cal")).toBe(ownId);
    expect(ownUrl.searchParams.get("occurrenceStart")).toBe(ownEvent.startsAt);
    expect(ownUrl.searchParams.get("occurrenceEnd")).toBe(ownEvent.endsAt);
    expect(links[0]!.getAttribute("href")).toContain("event=" + encodeURIComponent(ownEvent.id));
    expect(links[1]!.getAttribute("href")).toBe("/app?date=2026-11-27");
    expect(links[1]!.title).toBe(copy["ty.viewOnly"]);
    expect(links[1]!.querySelector(".ty-readonly")?.textContent).toBe(copy["ty.readOnlyCalendar"]);
    expect(app.get("ty-next-open").getAttribute("href")).toBe("/app?date=2026-11-27");
    expect(app.get("ty-next-open").textContent).toBe(copy["ty.viewOnly"]);
    expect(app.get("ty-owned-calendar-ids").textContent).not.toContain("<calendar>");
    expect(app.document.querySelector("calendar,img")).toBeNull();
  });

  it("renders user content safely in the next card and week board as well as the day list", async () => {
    const dangerous = '<img src=x onerror="alert(1)"> & 日程';
    const dangerousLocation = '<svg onload="alert(1)"> 地点';
    const dangerousCalendar = '<script>alert(1)</script>';
    const item = event("safe", "2026-11-27", { summary: dangerous, location: dangerousLocation, startsAt: local("2026-11-27", "13:00"), endsAt: local("2026-11-27", "14:00") });
    const payload = { calendars: [{ id: "owned", name: dangerousCalendar }, { id: "shared", name: "共享日历" }], events: [item] };
    const app = mount({ fetch: async () => response(payload), nextFetch: async () => response(payload) });
    await app.ready();
    expect(app.get("ty-next-title").textContent).toBe(dangerous);
    expect(app.get("ty-next-note").textContent).toBe(dangerousLocation);
    expect(app.get("ty-next-title").children).toHaveLength(0);
    expect(app.get("ty-next-note").children).toHaveLength(0);
    expect(app.dayButton("2026-11-27").querySelector(".ty-board-event-title")?.textContent).toBe(dangerous);
    expect(app.get("ty-event-list").textContent).toContain(dangerousCalendar);
    for (const host of [app.get("ty-next-content"), app.get("ty-week-days"), app.get("ty-event-list")]) {
      expect(host.querySelector("img,svg,script")).toBeNull();
      expect(Array.from(host.querySelectorAll("*")).flatMap(node => Array.from(node.attributes).filter(attribute => /^on/i.test(attribute.name)))).toEqual([]);
    }
  });

  it("keeps the month data notice out of the visible interface, navigates months and selects a day in its week", async () => {
    const payload = { calendars: owned, events: [event("in-week", "2026-11-27"), event("padding-only", "2026-11-22")] };
    const app = mount({ fetch: async () => response(payload) });
    await app.ready();
    const cell = (date: string) => app.get("ty-month-days").querySelector<HTMLButtonElement>(`[data-date="${date}"]`)!;
    expect(cell("2026-11-27").dataset.loaded).toBe("true");
    expect(cell("2026-11-27").querySelector(".ty-month-dot")).not.toBeNull();
    expect(cell("2026-11-22").dataset.loaded).toBe("false");
    expect(cell("2026-11-22").querySelector(".ty-month-dot")).toBeNull();
    expect(app.get("ty-month-days").querySelectorAll(".is-current-week")).toHaveLength(7);
    const notice = app.get("ty-month-notice");
    expect(!notice || (notice.hidden && !notice.textContent)).toBe(true);
    app.click("ty-next-month");
    expect(app.get("ty-month-label").textContent).toContain("12月");
    expect(app.fetch).toHaveBeenCalledTimes(1);
    cell("2026-12-03").click();
    await app.ready();
    expect(app.get("ty-calendar-link").getAttribute("href")).toBe("/app?date=2026-12-03");
    expect(app.document.activeElement?.getAttribute("data-date")).toBe("2026-12-03");
    expect(app.fetch).toHaveBeenCalledTimes(2);
    app.click("ty-prev-month");
    expect(app.get("ty-month-label").textContent).toContain("11月");
  });

  it("loads the full month independently on desktop and marks dates outside the selected week", async () => {
    const payload = { calendars: owned, events: [event("in-week", "2026-11-27"), event("outside-week", "2026-11-22")] };
    const app = mount({ desktop: true, fetch: async () => response(payload), monthFetch: async () => response(payload) });
    await app.ready();
    const cell = (date: string) => app.get("ty-month-days").querySelector<HTMLButtonElement>(`[data-date="${date}"]`)!;
    await vi.waitFor(() => expect(cell("2026-11-22").dataset.loaded).toBe("true"));
    expect(cell("2026-11-22").querySelector(".ty-month-dot")).not.toBeNull();
    const ranges = app.monthFetch.mock.calls.map(([url]) => {
      const params = new URL(url, app.page.window.location.origin).searchParams;
      return Date.parse(params.get("to") || "") - Date.parse(params.get("from") || "");
    });
    expect(ranges.some(span => span >= 28 * 864e5 && span <= 33 * 864e5)).toBe(true);
  });
});

describe("home keyboard, reading size and touch interaction", () => {
  it("opens the real font panel and delegates to the existing reading preference setter", async () => {
    const app = mount({ withReading: true });
    await app.ready();
    const api = (app.page.window as unknown as { BwcReadingPreferences: { setScale(value: string): unknown } }).BwcReadingPreferences;
    const setter = vi.spyOn(api, "setScale");
    const toggle = app.document.querySelector<HTMLButtonElement>("[data-reading-toggle]")!;
    toggle.click();
    expect(app.get("ty-reading-popover").hidden).toBe(false);
    app.get("ty-reading-popover").querySelector<HTMLButtonElement>('[data-reading-preset="130"]')!.click();
    expect(setter).toHaveBeenCalledWith("130");
    expect(app.page.window.localStorage.getItem("bwc.readingScale")).toBe("130");
    expect(app.document.documentElement.dataset.readingLarge).toBe("true");
    expect(app.get("ty-reading-popover").hidden).toBe(true);
    expect(app.document.activeElement).toBe(toggle);
    toggle.click();
    expect(app.get("ty-reading-popover").querySelector<HTMLElement>('[data-reading-preset="130"] [data-reading-check]')!.hidden).toBe(false);
    app.press("Escape", {}, app.document.activeElement!);
    expect(app.get("ty-reading-popover").hidden).toBe(true);
    expect(app.document.activeElement).toBe(toggle);
  });

  it("keeps the real font panel's persistence warning visible when storage is blocked", async () => {
    const app = mount({ withReading: true, blockedStorage: true });
    await app.ready();
    app.document.querySelector<HTMLButtonElement>("[data-reading-toggle]")!.click();
    app.get("ty-reading-popover").querySelector<HTMLButtonElement>('[data-reading-preset="115"]')!.click();
    expect(app.document.documentElement.style.fontSize).toBe("115%");
    expect(app.get("ty-reading-popover").hidden).toBe(false);
    expect(app.get("ty-reading-popover").querySelector<HTMLElement>("[data-reading-storage-warning]")!.hidden).toBe(false);
    expect(app.get("ty-reading-popover").textContent).toContain(copy["reading.storageUnavailable"]);
    expect(app.get("ty-reading-popover").textContent).not.toContain("已保存");
  });

  it("supports previous/next day, today, new-plan and search shortcuts on the home page", async () => {
    const app = mount();
    await app.ready();
    app.press("ArrowLeft");
    expect(app.get("ty-calendar-link").getAttribute("href")).toBe("/app?date=2026-11-26");
    app.press("ArrowRight");
    expect(app.get("ty-calendar-link").getAttribute("href")).toBe("/app?date=2026-11-27");
    app.select("2026-11-25");
    app.press("T");
    expect(app.get("ty-calendar-link").getAttribute("href")).toBe("/app?date=2026-11-27");
    const destinations: string[] = [];
    app.document.addEventListener("click", event => {
      const target = event.target as Element;
      const link = target.closest<HTMLAnchorElement>("[data-ty-new]");
      if (link) { event.preventDefault(); destinations.push(link.getAttribute("href")!); }
    }, true);
    app.press("N");
    expect(destinations).toEqual(["/app?date=2026-11-27&new=1"]);
    expect(app.press("/").defaultPrevented).toBe(true);
    expect(app.document.activeElement).toBe(app.get("ty-search-input"));
    const input = app.get("ty-search-input") as HTMLInputElement;
    input.value = "复诊";
    app.press("Escape", {}, input);
    expect(input.value).toBe("");
    const form = app.get("ty-search-form") as HTMLFormElement;
    expect(form.getAttribute("action")).toBe("/app/search");
    expect(form.method).toBe("get");
    input.value = "复诊 & 血糖";
    expect(new app.page.window.FormData(form).get("q")).toBe("复诊 & 血糖");
  });

  it("routes the new shortcut to calendar setup when no owned calendar exists", async () => {
    const app = mount({ canCreate: false });
    await app.ready();
    const clicks: string[] = [];
    app.document.addEventListener("click", event => {
      const link = (event.target as Element).closest<HTMLAnchorElement>("[data-ty-new]");
      if (link) { event.preventDefault(); clicks.push(link.getAttribute("href")!); }
    }, true);
    app.press("n");
    expect(clicks).toEqual(["/app/calendars"]);
    expect(app.get("ty-new-fab").querySelector("svg")).not.toBeNull();
    expect(app.get("ty-new-fab").getAttribute("aria-label")).toBe(copy["ty.createCalendar"]);
  });

  it.each([
    ["input", {}],
    ["composition", { isComposing: true }],
    ["control", { ctrlKey: true }],
    ["command", { metaKey: true }],
    ["alt", { altKey: true }],
  ] as Array<[string, KeyboardEventInit]>)("does not run shortcuts during %s interaction", async (kind, modifiers) => {
    const app = mount();
    await app.ready();
    const clicked = vi.spyOn(app.get("ty-top-new"), "click");
    const target = kind === "input" ? app.get("ty-search-input") : app.document;
    if (kind === "input") app.get("ty-search-input").focus();
    for (const key of ["ArrowLeft", "ArrowRight", "t", "n", "/"]) app.press(key, modifiers, target);
    expect(app.get("ty-calendar-link").getAttribute("href")).toBe("/app?date=2026-11-27");
    expect(clicked).not.toHaveBeenCalled();
    expect(app.fetch).toHaveBeenCalledTimes(1);
    if (kind !== "input") expect(app.document.activeElement).not.toBe(app.get("ty-search-input"));
  });

  it("does not run shortcuts under an open text panel or dialog and beats the global search handler", async () => {
    const app = mount({ withReading: true });
    await app.ready();
    const fallbackSearch = vi.fn();
    app.document.addEventListener("keydown", event => {
      if (event.key === "/" && !event.defaultPrevented) fallbackSearch();
    }, true);
    app.press("/");
    expect(app.document.activeElement).toBe(app.get("ty-search-input"));
    expect(fallbackSearch).not.toHaveBeenCalled();
    app.document.querySelector<HTMLButtonElement>("[data-reading-toggle]")!.click();
    app.press("ArrowLeft");
    app.press("/");
    expect(app.get("ty-calendar-link").getAttribute("href")).toBe("/app?date=2026-11-27");
    expect(fallbackSearch).not.toHaveBeenCalled();
    app.press("Escape");
    const dialog = app.document.createElement("div");
    dialog.setAttribute("role", "dialog");
    app.document.body.append(dialog);
    app.press("ArrowRight");
    app.press("n");
    app.press("/");
    expect(app.get("ty-calendar-link").getAttribute("href")).toBe("/app?date=2026-11-27");
    expect(fallbackSearch).not.toHaveBeenCalled();
  });

  it("changes week on a horizontal swipe and suppresses the click it would otherwise generate", async () => {
    const app = mount();
    await app.ready();
    const strip = app.document.querySelector<HTMLElement>(".ty-week-scroll")!;
    const pointer = (type: string, x: number, y: number) => {
      const event = new app.page.window.MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y });
      Object.defineProperty(event, "pointerId", { value: 1 });
      strip.dispatchEvent(event);
      return event;
    };
    pointer("pointerdown", 240, 40);
    expect(pointer("pointerup", 150, 45).defaultPrevented).toBe(true);
    await app.ready();
    expect(app.get("ty-calendar-link").getAttribute("href")).toBe("/app?date=2026-12-04");
    app.dayButton("2026-11-30").click();
    expect(app.get("ty-calendar-link").getAttribute("href")).toBe("/app?date=2026-12-04");
    expect(app.fetch).toHaveBeenCalledTimes(2);
  });

  it("leaves vertical scrolling, short drags and cancelled pointers available", async () => {
    const app = mount();
    await app.ready();
    const strip = app.document.querySelector<HTMLElement>(".ty-week-scroll")!;
    const pointer = (type: string, x: number, y: number) => {
      const event = new app.page.window.MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y });
      Object.defineProperty(event, "pointerId", { value: 1 });
      strip.dispatchEvent(event);
      return event;
    };
    pointer("pointerdown", 200, 40);
    expect(pointer("pointerup", 130, 150).defaultPrevented).toBe(false);
    pointer("pointerdown", 200, 40);
    expect(pointer("pointerup", 160, 40).defaultPrevented).toBe(false);
    pointer("pointerdown", 200, 40);
    pointer("pointercancel", 200, 40);
    expect(pointer("pointerup", 100, 40).defaultPrevented).toBe(false);
    expect(app.fetch).toHaveBeenCalledTimes(1);
    app.select("2026-11-25");
    expect(app.get("ty-calendar-link").getAttribute("href")).toBe("/app?date=2026-11-25");
  });

  it("changes week directly at large reading sizes without an internal scroll phase", async () => {
    const app = mount({ withReading: true });
    await app.ready();
    const api = (app.page.window as unknown as { BwcReadingPreferences: { setScale(value: string): unknown } }).BwcReadingPreferences;
    api.setScale("140");
    const strip = app.document.querySelector<HTMLElement>(".ty-week-scroll")!;
    const pointer = (type: string, x: number) => {
      const event = new app.page.window.MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: 40 });
      Object.defineProperty(event, "pointerId", { value: 1 });
      strip.dispatchEvent(event);
    };
    pointer("pointerdown", 200); pointer("pointerup", 100);
    await app.ready();
    expect(app.fetch).toHaveBeenCalledTimes(2);
    expect(app.get("ty-calendar-link").getAttribute("href")).toBe("/app?date=2026-12-04");
    expect(strip.scrollLeft).toBe(0);
    app.dayButton("2026-11-30").click();
    expect(app.get("ty-calendar-link").getAttribute("href")).toBe("/app?date=2026-12-04");
  });

  it("preserves search caret and scroll while ticks skip input and composition", async () => {
    let now = new Date("2026-11-27T12:00:00").getTime();
    const next = event("soon", "2026-11-27", { startsAt: local("2026-11-27", "12:20"), endsAt: local("2026-11-27", "13:20") });
    const payload = { calendars: owned, events: [next] };
    const app = mount({ now: () => now, fetch: async () => response(payload), nextFetch: async () => response(payload) });
    await app.ready();
    const input = app.get("ty-search-input") as HTMLInputElement;
    input.value = "复诊日程";
    input.focus(); input.setSelectionRange(1, 3);
    const day = app.dayButton("2026-11-27");
    app.document.documentElement.scrollTop = 80;
    now += 120000;
    app.tick();
    expect(app.dayButton("2026-11-27")).toBe(day);
    expect(app.get("ty-next-countdown").textContent).toBe("还有 20 分钟");
    expect(input.value).toBe("复诊日程");
    expect([input.selectionStart, input.selectionEnd]).toEqual([1, 3]);
    input.dispatchEvent(new app.page.window.CompositionEvent("compositionstart", { bubbles: true }));
    input.blur();
    app.tick();
    expect(app.get("ty-next-countdown").textContent).toBe("还有 20 分钟");
    app.press("ArrowLeft");
    expect(app.get("ty-calendar-link").getAttribute("href")).toBe("/app?date=2026-11-27");
    input.dispatchEvent(new app.page.window.CompositionEvent("compositionend", { bubbles: true }));
    app.tick();
    expect(app.get("ty-next-countdown").textContent).toBe("还有 18 分钟");
    expect(app.document.documentElement.scrollTop).toBe(80);
    expect(app.get("ty-search-input")).toBe(input);
    expect([input.selectionStart, input.selectionEnd]).toEqual([1, 3]);
    expect(app.fetch).toHaveBeenCalledTimes(1);
    expect(app.nextFetch).toHaveBeenCalledTimes(1);
  });

  it("coalesces service-worker and resume signals across both request windows", async () => {
    const pendingNext = deferred<ResponseLike>();
    const app = mount({ nextFetch: () => pendingNext.promise });
    await vi.waitFor(() => expect(app.get("ty-selected-total").textContent).toBe("0"));
    app.nextFetch.mockResolvedValueOnce(response(empty()));
    app.serviceWorker.dispatchEvent(new app.page.window.MessageEvent("message", { data: { type: "bwc-events-sync" } }));
    app.page.window.dispatchEvent(new app.page.window.Event("online"));
    app.document.dispatchEvent(new app.page.window.Event("visibilitychange"));
    expect(app.allFetch).toHaveBeenCalledTimes(2);
    expect(app.nextFetch.mock.calls[0]![1]?.signal?.aborted).toBe(false);
    pendingNext.resolve(response(empty()));
    await vi.waitFor(() => expect(app.allFetch).toHaveBeenCalledTimes(4));
    await app.ready();
    expect(app.fetch).toHaveBeenCalledTimes(2);
    expect(app.nextFetch).toHaveBeenCalledTimes(2);
  });
});

describe("home main scroll preservation", () => {
  function resetMainScrollOnRedraw(app: ReturnType<typeof mount>) {
    const main = app.get("test-home-main");
    const week = app.get("ty-week-days");
    const replace = week.replaceChildren.bind(week);
    // JSDOM has no layout. Model a browser clamping the nested scroll host
    // while its children are replaced, so keeping an untouched value cannot pass.
    const redraw = vi.spyOn(week, "replaceChildren").mockImplementation((...nodes) => {
      replace(...nodes);
      main.scrollTop = 0;
      main.scrollLeft = 0;
    });
    return { main, redraw };
  }

  it("restores main scroll during resize without moving the Chinese search caret", async () => {
    const app = mount({ withMain: true });
    await app.ready();
    const { main, redraw } = resetMainScrollOnRedraw(app);
    main.scrollTop = 420;
    app.document.documentElement.scrollTop = 80;
    const input = app.get("ty-search-input") as HTMLInputElement;
    input.focus(); input.value = "复诊计划"; input.setSelectionRange(1, 3);
    input.dispatchEvent(new app.page.window.CompositionEvent("compositionstart", { bubbles: true }));

    app.page.window.dispatchEvent(new app.page.window.Event("resize"));

    expect(redraw).toHaveBeenCalledTimes(1);
    expect(main.scrollTop).toBe(420);
    expect(main.scrollLeft).toBe(0);
    expect(app.document.documentElement.scrollTop).toBe(80);
    expect(app.document.activeElement).toBe(input);
    expect(input.value).toBe("复诊计划");
    expect([input.selectionStart, input.selectionEnd]).toEqual([1, 3]);
    app.tick();
    expect(redraw).toHaveBeenCalledTimes(1);
    expect(app.fetch).toHaveBeenCalledTimes(1);
    expect(app.nextFetch).toHaveBeenCalledTimes(1);
  });

  it("restores main scroll and date focus through loading and refreshed data", async () => {
    const app = mount({ withMain: true });
    await app.ready();
    const { main, redraw } = resetMainScrollOnRedraw(app);
    main.scrollTop = 560;
    app.document.documentElement.scrollTop = 80;
    app.dayButton("2026-11-27").focus();
    const pending = deferred<ResponseLike>();
    app.fetch.mockImplementationOnce(() => pending.promise);
    app.page.window.dispatchEvent(new app.page.window.Event("online"));
    await vi.waitFor(() => expect(app.fetch).toHaveBeenCalledTimes(2));

    expect(redraw).toHaveBeenCalled();
    expect(main.scrollTop).toBe(560);
    expect(app.document.documentElement.scrollTop).toBe(80);
    expect(app.document.activeElement).toBe(app.dayButton("2026-11-27"));
    expect(app.get("ty-selected-total").textContent).toBe("—");

    pending.resolve(response({ calendars: owned, events: [event("refreshed-inner-scroll", "2026-11-27")] }));
    await app.ready();

    expect(main.scrollTop).toBe(560);
    expect(app.document.documentElement.scrollTop).toBe(80);
    expect(app.document.activeElement).toBe(app.dayButton("2026-11-27"));
    expect(app.get("ty-event-list").textContent).toContain("refreshed-inner-scroll");
    expect(app.get("ty-selected-total").textContent).toBe("1");
    expect(app.fetch).toHaveBeenCalledTimes(2);
    expect(app.nextFetch).toHaveBeenCalledTimes(2);
  });
});

describe("home focus across asynchronous refreshes", () => {
  it("restores the same event instance and reserves the list footprint while it reloads", async () => {
    const item = event("focused-instance", "2026-11-27");
    const payload = { calendars: owned, events: [item] };
    const app = mount({ fetch: async () => response(payload) });
    await app.ready();
    const list = app.get("ty-event-list");
    const before = list.querySelector<HTMLAnchorElement>("a")!;
    const identity = before.dataset.eventKey;
    vi.spyOn(list, "getBoundingClientRect").mockReturnValue({
      x: 0, y: 0, width: 320, height: 240, top: 0, right: 320, bottom: 240, left: 0, toJSON: () => ({}),
    });
    before.focus();
    app.document.documentElement.scrollTop = 600;
    const pending = deferred<ResponseLike>();
    app.fetch.mockImplementationOnce(() => pending.promise);
    app.page.window.dispatchEvent(new app.page.window.Event("online"));
    await vi.waitFor(() => expect(app.fetch).toHaveBeenCalledTimes(2));
    expect(list.children).toHaveLength(0);
    expect(list.style.minHeight).toBe("240px");
    expect(app.document.activeElement).toBe(app.document.body);
    expect(app.get("ty-selected-total").textContent).toBe("—");
    pending.resolve(response({ calendars: owned, events: [{ ...item, summary: "刷新后的同一实例" }] }));
    await app.ready();
    const after = list.querySelector<HTMLAnchorElement>("a")!;
    expect(after).not.toBe(before);
    expect(after.dataset.eventKey).toBe(identity);
    expect(app.document.activeElement).toBe(after);
    expect(list.style.minHeight).toBe("");
    expect(app.document.documentElement.scrollTop).toBe(600);
  });

  it("leaves focus and the search caret where the user moved them during a request", async () => {
    const payload = { calendars: owned, events: [event("focused-instance", "2026-11-27")] };
    const app = mount({ fetch: async () => response(payload) });
    await app.ready();
    app.get("ty-event-list").querySelector<HTMLAnchorElement>("a")!.focus();
    const pending = deferred<ResponseLike>();
    app.fetch.mockImplementationOnce(() => pending.promise);
    app.page.window.dispatchEvent(new app.page.window.Event("online"));
    await vi.waitFor(() => expect(app.fetch).toHaveBeenCalledTimes(2));
    const input = app.get("ty-search-input") as HTMLInputElement;
    input.focus(); input.value = "复诊计划"; input.setSelectionRange(1, 3);
    pending.resolve(response(payload));
    await app.ready();
    expect(app.document.activeElement).toBe(input);
    expect(input.value).toBe("复诊计划");
    expect([input.selectionStart, input.selectionEnd]).toEqual([1, 3]);
  });

  it("releases the reserved height and clears pending event focus on failure", async () => {
    const payload = { calendars: owned, events: [event("focused-instance", "2026-11-27")] };
    const app = mount({ fetch: async () => response(payload) });
    await app.ready();
    const list = app.get("ty-event-list");
    vi.spyOn(list, "getBoundingClientRect").mockReturnValue({
      x: 0, y: 0, width: 320, height: 180, top: 0, right: 320, bottom: 180, left: 0, toJSON: () => ({}),
    });
    list.querySelector<HTMLAnchorElement>("a")!.focus();
    const pending = deferred<ResponseLike>();
    app.fetch.mockImplementationOnce(() => pending.promise);
    app.page.window.dispatchEvent(new app.page.window.Event("online"));
    await vi.waitFor(() => expect(app.fetch).toHaveBeenCalledTimes(2));
    expect(list.style.minHeight).toBe("180px");
    pending.reject(new Error("connection lost"));
    await app.ready();
    expect(list.style.minHeight).toBe("");
    expect(app.get("ty-selected-total").textContent).toBe("—");
    expect(app.get("ty-retry").hidden).toBe(false);
    expect(app.document.activeElement).toBe(app.document.body);
    app.fetch.mockResolvedValueOnce(response(payload));
    app.click("ty-retry");
    await app.ready();
    expect(app.document.activeElement).not.toBe(list.querySelector("a"));
  });
});


describe("home responsive declarations and explicit width budgets", () => {
  const stylesheet = parseCss(readFileSync(fileURLToPath(new URL("../src/public/tangyou.css", import.meta.url)), "utf8"));

  // Resolve a property's source-order cascade across every matching declaration,
  // including repeated selector blocks and nested media/container ancestry.
  // These are contract/budget checks; visual-sweep records actual browser geometry.
  function value(selector: string, property: string, scopes: string[] = []) {
    let result = "", important = false;
    stylesheet.walkRules(rule => {
      if (!rule.selectors.includes(selector)) return;
      const ancestry: string[] = [];
      let parent = rule.parent;
      while (parent && parent.type !== "root") {
        if (parent.type === "atrule") ancestry.unshift((parent as AtRule).name + ":" + (parent as AtRule).params);
        parent = parent.parent;
      }
      if (JSON.stringify(ancestry) !== JSON.stringify(scopes)) return;
      rule.walkDecls(property, declaration => {
        if (important && !declaration.important) return;
        important = !!declaration.important;
        result = declaration.value;
      });
    });
    expect(result, "Missing declaration: " + selector + " / " + property + " / " + scopes.join(" > ")).not.toBe("");
    return result;
  }
  function pixels(length: string, fontSize: number, containerWidth = 0, viewportWidth = containerWidth) {
    const unitPixels = (amount: string, unit = "px") => Number(amount) * (
      unit === "em" || unit === "rem" ? fontSize :
      unit === "cqw" ? containerWidth / 100 : unit === "vw" ? viewportWidth / 100 : 1
    );
    const simple = /^([\d.]+)(px|em|rem|cqw|vw)?$/.exec(length);
    if (simple) return unitPixels(simple[1]!, simple[2] || "px");
    const fluid = /^clamp\(([\d.]+)(px|em|rem),([\d.]+)(px|em|rem|cqw|vw),([\d.]+)(px|em|rem)\)$/.exec(length);
    expect(fluid, "Unresolved declared length: " + length).not.toBeNull();
    return Math.min(unitPixels(fluid![5]!, fluid![6]!), Math.max(unitPixels(fluid![1]!, fluid![2]!), unitPixels(fluid![3]!, fluid![4]!)));
  }
  const mobileScope = ["media:(max-width:55.999em)"];
  const mobileNavScope = ["media:(max-width:699px)"];
  const tabletScope = ["media:(min-width:43.75em) and (max-width:55.999em)"];
  const desktopScope = ["media:(min-width:56em)"];

  it.each([360, 375, 390, 430].flatMap(viewport => [100, 115, 124, 130, 140].map(scale => ({ viewport, scale }))))(
    "fits seven 44px date targets at $viewport px / $scale percent with a 15px native scrollbar",
    ({ viewport, scale }) => {
      const fontSize = 16 * scale / 100;
      const contentWidth = viewport - 15;
      const adaptivePadding = /^min\(([\d.]+)px,max\(0px,calc\(\(100cqw - ([\d.]+)px\) \/ 2\)\)\)$/.exec(
        value(".ty-home-layout", "padding-inline", mobileScope)
      );
      expect(adaptivePadding).not.toBeNull();
      const horizontalPadding = Math.min(Number(adaptivePadding![1]), Math.max(0, (contentWidth - Number(adaptivePadding![2])) / 2));
      const cardBorder = pixels(value(".ty-card", "border").split(" ")[0]!, fontSize);
      const cardPadding = value(".ty-home .ty-week-card", "padding").split(" ");
      expect(cardPadding[1]).toBe("0");
      const gap = pixels(value(".ty-week-days", "gap"), fontSize);
      const minimumTarget = pixels(value(".ty-date-button", "min-width"), fontSize);
      const dateWidth = (contentWidth - 2 * horizontalPadding - 2 * cardBorder - 6 * gap) / 7;
      expect(value('html[data-tangyou="true"] body > main:has(#tangyou-home)', "padding")).toBe("0");
      expect(value(".ty-week-days", "grid-template-columns")).toBe("repeat(7,minmax(0,1fr))");
      expect(value(".ty-week-days", "min-width")).toBe("0");
      expect(value(".ty-week-scroll", "overflow")).toBe("visible");
      expect(value(".ty-home .ty-date-button", "width")).toBe("100%");
      expect(minimumTarget).toBeGreaterThanOrEqual(44);
      expect(dateWidth).toBeGreaterThanOrEqual(minimumTarget);
    }
  );

  it.each([
    { viewport: 896, scale: 140 }, { viewport: 1024, scale: 100 },
    { viewport: 1024, scale: 130 }, { viewport: 1040, scale: 100 },
    { viewport: 1120, scale: 100 }, { viewport: 1239, scale: 100 },
    { viewport: 1280, scale: 100 }, { viewport: 1280, scale: 130 },
    { viewport: 1440, scale: 100 }, { viewport: 1440, scale: 130 },
    { viewport: 1440, scale: 140 }, { viewport: 1680, scale: 100 },
    { viewport: 1920, scale: 130 },
  ])("retains 44px month and brand targets in the appropriate layout at $viewport px / $scale percent", ({ viewport, scale }) => {
    const fontSize = 16 * scale / 100;
    const bodyWidth = viewport - 15;
    const shell = "body:has(.ty-home-header)";
    const main = shell + " > main";
    const header = shell + " > header.ty-header";
    // Media-query em units use the initial font size, while the rail's em
    // length and the main container's em queries follow the reading setting.
    const railScope = viewport >= 90 * 16 ? ["media:(min-width:90em)"] : desktopScope;
    expect(value(header, "width", desktopScope)).toBe("var(--ty-sidebar-width)");
    expect(value(main, "margin-left", desktopScope)).toBe("var(--ty-sidebar-width)");
    expect(value(main, "width", desktopScope)).toBe("calc(100% - var(--ty-sidebar-width))");
    const sidebar = pixels(value(shell, "--ty-sidebar-width", railScope), fontSize);
    const containerWidth = bodyWidth - sidebar;
    const containerEm = containerWidth / fontSize;
    const tabletColumns = [...desktopScope, "container:ty-shell (min-width:64em) and (max-width:79.999em)"];
    const fluidColumns = [...desktopScope, "container:ty-shell (min-width:80em)"];
    const layoutScope = containerEm >= 80 ? fluidColumns : desktopScope;
    const layoutPadding = value(".ty-home-layout", "padding", layoutScope).split(" ");
    const horizontalPadding = pixels(layoutPadding[1]!, fontSize, containerWidth, viewport);
    const availableWidth = containerWidth - 2 * horizontalPadding;
    const gap = pixels(value(".ty-home-layout", "gap", layoutScope), fontSize, containerWidth, viewport);
    const monthPadding = pixels(value(".ty-home .ty-month", "padding").split(" ")[1]!, fontSize);
    const border = pixels(value(".ty-card", "border").split(" ")[0]!, fontSize);
    const minimumTarget = pixels(value(".ty-month-day", "min-width"), fontSize);
    let monthWidth: number;
    if (containerEm < 64) {
      expect(value(".ty-home-layout", "grid-template-columns", desktopScope)).toBe("minmax(0,1fr)");
      expect(value(".ty-home-layout", "grid-template-areas", desktopScope)).toBe('"next" "week" "agenda" "month"');
      monthWidth = availableWidth;
    } else if (containerEm < 80) {
      expect(value(".ty-home-layout", "grid-template-columns", tabletColumns)).toBe("minmax(0,1.7fr) minmax(0,1fr)");
      monthWidth = (availableWidth - gap) / 2.7;
      expect(value(".ty-home-layout", "grid-template-areas", tabletColumns)).toBe('"next next" "week week" "agenda month"');
    } else {
      const fluid = /^minmax\(0,clamp\(([\d.]+em),([\d.]+cqw),([\d.]+em)\)\) minmax\(0,1fr\)$/.exec(value(".ty-home-layout", "grid-template-columns", fluidColumns));
      expect(fluid).not.toBeNull();
      monthWidth = pixels("clamp(" + fluid![1] + "," + fluid![2] + "," + fluid![3] + ")", fontSize, containerWidth, viewport);
      expect(monthWidth + gap).toBeLessThan(availableWidth);
      expect(value(".ty-home-layout", "grid-template-areas", fluidColumns)).toBe('"next week" "month week" "month agenda" "overview agenda" ". agenda"');
    }
    expect(minimumTarget).toBeGreaterThanOrEqual(44);
    expect((monthWidth - 2 * monthPadding - 2 * border) / 7).toBeGreaterThanOrEqual(minimumTarget);
    expect(pixels(value(".ty-home-header .ty-brand", "min-width"), fontSize)).toBeGreaterThanOrEqual(44);
    expect(pixels(value(".ty-home-header .ty-brand", "min-height"), fontSize)).toBeGreaterThanOrEqual(44);
  });

  it("keeps viewport and available-container units distinct in width budgets", () => {
    expect(pixels("2vw", 16, 825, 1040)).toBeCloseTo(20.8);
    expect(pixels("2cqw", 16, 825, 1040)).toBeCloseTo(16.5);
  });

  it("confines the desktop board's minimum column width to the board scroller", () => {
    expect(value(".ty-week-days", "grid-template-columns", desktopScope)).toBe("repeat(7,minmax(0,1fr))");
    expect(value(".ty-week-scroll", "overflow-x", desktopScope)).toBe("auto");
    expect(value(".ty-week-scroll", "max-width")).toBe("100%");
    expect(value(".ty-home-layout", "grid-template-columns", [...desktopScope, "container:ty-shell (min-width:80em)"]))
      .toBe("minmax(0,clamp(16em,30cqw,38em)) minmax(0,1fr)");
    expect(value(".ty-home-top", "max-width", desktopScope)).toBe("none");
    expect(value(".ty-home-layout", "max-width", desktopScope)).toBe("none");
  });

  it("queries the main content width at every reading size and displays only one weekday label", () => {
    const shells: string[] = [];
    stylesheet.walkDecls("container", declaration => {
      if (/^ty-shell\s*\//.test(declaration.value)) shells.push((declaration.parent as Rule).selector);
    });
    expect(shells).toEqual(['html[data-tangyou="true"] body > main:has(#tangyou-home)']);
    expect(value(".ty-weekday-narrow", "display")).toBe("none");
    expect(value(".ty-weekday-full", "display", ["container:ty-shell (max-width:26em)"])).toBe("none");
    expect(value(".ty-weekday-narrow", "display", ["container:ty-shell (max-width:26em)"])).toBe("inline");
  });

  it("reserves the complete fixed 56px floating-button footprint at every reading size", () => {
    const body = "body:has(#tangyou-home)";
    const main = 'html[data-tangyou="true"] body:has(#tangyou-home) > main';
    const clearance = /^calc\(var\(--ty-nav-height\) \+ var\(--ty-home-fab-size\) \+ var\(--ty-home-fab-gap\) \+ ([\d.]+)px\)$/.exec(
      value('body:has(#tangyou-home[data-can-create="true"])', "padding-bottom", mobileScope)
    );
    const navigation = /^calc\(([\d.]+)px \+ env\(safe-area-inset-bottom,0px\)\)$/.exec(
      value('html[data-tangyou="true"]', "--ty-nav-height", mobileNavScope)
    );
    expect(clearance).not.toBeNull();
    expect(navigation).not.toBeNull();
    expect(value(body, "display", mobileScope)).toBe("flex");
    expect(value(body, "flex-direction", mobileScope)).toBe("column");
    expect(value(body, "height", mobileScope)).toBe("100dvh");
    expect(value(body, "min-height", mobileScope)).toBe("0");
    expect(value(body, "box-sizing", mobileScope)).toBe("border-box");
    expect(value(body, "overflow", mobileScope)).toBe("hidden");
    expect(value(body, "padding-bottom", mobileScope)).toBe("var(--ty-nav-height)");
    expect(value(".ty-home-header", "flex", mobileScope)).toBe("0 0 auto");
    expect(value(main, "flex", mobileScope)).toBe("1 1 auto");
    expect(value(main, "min-height", mobileScope)).toBe("0");
    expect(value(main, "overflow", mobileScope)).toBe("auto");
    expect(value(main, "padding-bottom", mobileScope)).toBe("16px");
    expect(value(main, "scroll-padding-block", mobileScope)).toBe("16px");
    expect(value(".ty-new-fab", "width")).toBe("var(--ty-home-fab-size)");
    expect(value(".ty-new-fab", "height")).toBe("var(--ty-home-fab-size)");
    expect(value(".ty-new-fab", "bottom")).toBe("calc(var(--ty-nav-height,80px) + var(--ty-home-fab-gap))");
    expect(value(".ty-home .ty-new-fab .ty-icon", "width")).toBe("24px");
    expect(value(".ty-home .ty-new-fab .ty-icon", "height")).toBe("24px");
    expect(value('html[data-tangyou="true"] body', "padding-bottom")).toBe("var(--ty-nav-height)");
    // The new action area is outside the clipped main viewport. Check the
    // declared arithmetic at every scale and safe area; geometry is scanned separately.
    for (const scale of [100, 115, 130, 140]) {
      const size = pixels(value(body, "--ty-home-fab-size"), 16 * scale / 100);
      const navGap = pixels(value(body, "--ty-home-fab-gap"), 16 * scale / 100);
      expect(size).toBe(56);
      expect(navGap).toBeGreaterThanOrEqual(8);
      for (const safeArea of [0, 34]) {
        const navHeight = Number(navigation![1]) + safeArea;
        const actionArea = navHeight + size + navGap + Number(clearance![1]);
        const fabTopFromBottom = navHeight + navGap + size;
        expect(navHeight).toBeGreaterThanOrEqual(80 + safeArea);
        expect(actionArea).toBeGreaterThanOrEqual(152 + safeArea);
        expect(actionArea - fabTopFromBottom).toBeGreaterThanOrEqual(8);
      }
    }
  });
});

describe("home calendar identity and compact labels", () => {
  it.each([
    { name: "a single owned calendar", calendars: owned, eventCalendar: "owned", expected: false },
    { name: "multiple visible calendars", calendars: [...owned, { id: "shared", name: "家人日历" }], eventCalendar: "owned", expected: true },
    { name: "a single shared calendar", calendars: [{ id: "shared", name: "家人日历" }], eventCalendar: "shared", expected: true },
  ])("shows the source name only when useful: $name", async ({ calendars, eventCalendar, expected }) => {
    const app = mount({ fetch: async () => response({ calendars, events: [event("item", "2026-11-27", { calendarId: eventCalendar })] }) });
    await app.ready();
    const calendarName = calendars.find(calendar => calendar.id === eventCalendar)!.name;
    expect(app.get("ty-event-list").textContent!.includes(calendarName)).toBe(expected);
    if (eventCalendar === "shared") {
      expect(app.get("ty-event-list").querySelector("a")!.getAttribute("href")).toBe("/app?date=2026-11-27");
      expect(app.get("ty-event-list").textContent).toContain(copy["ty.readOnlyCalendar"]);
    }
  });

  it.each(["#47785d", "#abc", "#abcd", "#aabbccdd"])("uses the API calendar color %s without adding a health category", async color => {
    const app = mount({ fetch: async () => response({ calendars: [{ ...owned[0]!, color }], events: [event("color", "2026-11-27")] }) });
    await app.ready();
    expect(app.get("ty-event-list").querySelector<HTMLElement>("a")!.style.getPropertyValue("--ty-event-color")).toBe(color);
  });

  it.each(["#abcde", "#abcdefg", 'red; background:url("https://invalid.test")', "var(--unsafe)"])("does not interpolate an invalid calendar color %s", async color => {
    const app = mount({ fetch: async () => response({ calendars: [{ ...owned[0]!, color }], events: [event("color", "2026-11-27")] }) });
    await app.ready();
    expect(app.get("ty-event-list").querySelector<HTMLElement>("a")!.style.getPropertyValue("--ty-event-color")).toBe("");
  });

  it("keeps complete accessible dates while exposing a compact weekday and hiding empty-week count space", async () => {
    const app = mount();
    await app.ready();
    const day = app.dayButton("2026-11-25");
    expect(day.querySelector(".ty-weekday-full")!.textContent).toBe("周三");
    expect(day.querySelector(".ty-weekday-narrow")!.textContent).toBe("三");
    expect(day.querySelector(".ty-weekday")!.getAttribute("aria-hidden")).toBe("true");
    expect(day.getAttribute("aria-label")).toContain("11月25日");
    expect(day.getAttribute("aria-label")).toContain("周三");
    expect(app.get("ty-week-days").classList.contains("is-empty-week")).toBe(true);
    expect(app.get("ty-week-days").querySelector(".ty-board-empty")).toBeNull();
    app.fetch.mockResolvedValueOnce(response({ calendars: owned, events: [event("new", "2026-11-27")] }));
    app.click("ty-retry");
    await app.ready();
    expect(app.get("ty-week-days").classList.contains("is-empty-week")).toBe(false);
  });
});

describe("independent full-month request lifecycle", () => {
  function cell(app: ReturnType<typeof mount>, date: string) {
    return app.get("ty-month-days").querySelector<HTMLButtonElement>('[data-date="' + date + '"]')!;
  }
  const payload = { calendars: owned, events: [event("week", "2026-11-27"), event("month", "2026-11-12")] };

  it("uses a bounded month window with the same secure transport options", async () => {
    const app = mount({ desktop: true, fetch: async () => response(payload), monthFetch: async () => response(payload) });
    await app.ready();
    await vi.waitFor(() => expect(cell(app, "2026-11-12").dataset.hasEvents).toBe("true"));
    expect(app.monthFetch).toHaveBeenCalledTimes(1);
    const [url, options] = app.monthFetch.mock.calls[0]!;
    const params = new URL(url, app.page.window.location.origin).searchParams;
    expect(params.get("from")).toBe(local("2026-10-31", "00:00"));
    expect(params.get("to")).toBe(local("2026-12-02", "00:00"));
    expect(options?.credentials).toBe("same-origin");
    expect(options?.cache).toBe("no-store");
    expect(options?.signal?.aborted).toBe(false);
    expect(cell(app, "2026-10-26").dataset.loaded).toBe("false");
    expect(app.get("ty-selected-total").textContent).toBe("1");
    expect(app.get("ty-week-total").textContent).toBe("1");
    expect(app.get("ty-month-days").querySelectorAll("button")).toHaveLength(42);
  });

  it("starts only when desktop becomes visible and coalesces resize events without disturbing other reads", async () => {
    const pending = deferred<ResponseLike>();
    const app = mount({ monthFetch: () => pending.promise });
    await app.ready();
    expect(app.monthFetch).not.toHaveBeenCalled();
    app.setDesktop(true);
    app.setDesktop(true);
    app.setDesktop(true);
    expect(app.monthFetch).toHaveBeenCalledTimes(1);
    expect(app.monthFetch.mock.calls[0]![1]?.signal?.aborted).toBe(false);
    pending.resolve(response(payload));
    await vi.waitFor(() => expect(cell(app, "2026-11-12").dataset.hasEvents).toBe("true"));
    app.setDesktop(true);
    app.select("2026-11-25");
    expect(app.monthFetch).toHaveBeenCalledTimes(1);
    expect(app.fetch).toHaveBeenCalledTimes(1);
    expect(app.nextFetch).toHaveBeenCalledTimes(1);
  });

  it("aborts a hidden month's read and rejects its late result", async () => {
    const pending = deferred<ResponseLike>();
    const app = mount({ desktop: true, fetch: async () => response(payload), monthFetch: () => pending.promise });
    await app.ready();
    const signal = app.monthFetch.mock.calls[0]![1]?.signal;
    app.setDesktop(false);
    expect(signal?.aborted).toBe(true);
    pending.resolve(response(payload));
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(cell(app, "2026-11-12").dataset.loaded).toBe("false");
    expect(cell(app, "2026-11-27").dataset.hasEvents).toBe("true");
    app.monthFetch.mockResolvedValueOnce(response(payload));
    app.setDesktop(true);
    await vi.waitFor(() => expect(cell(app, "2026-11-12").dataset.hasEvents).toBe("true"));
    expect(app.monthFetch).toHaveBeenCalledTimes(2);
  });

  it("cancels a previous month and ignores it after the next month succeeds", async () => {
    const pending = deferred<ResponseLike>();
    const app = mount({ desktop: true, monthFetch: () => pending.promise });
    await app.ready();
    app.monthFetch.mockResolvedValueOnce(response({ calendars: owned, events: [event("december", "2026-12-03")] }));
    app.click("ty-next-month");
    await vi.waitFor(() => expect(cell(app, "2026-12-03").dataset.hasEvents).toBe("true"));
    expect(app.monthFetch.mock.calls[0]![1]?.signal?.aborted).toBe(true);
    pending.resolve(response({ calendars: owned, events: [event("stale", "2026-12-04")] }));
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(cell(app, "2026-12-03").dataset.hasEvents).toBe("true");
    expect(cell(app, "2026-12-04").dataset.hasEvents).toBe("false");
    expect(app.get("ty-month-days").querySelectorAll("button")).toHaveLength(35);
    cell(app, "2026-12-03").click();
    await app.ready();
    expect(app.get("ty-calendar-link").getAttribute("href")).toBe("/app?date=2026-12-03");
    expect(app.monthFetch).toHaveBeenCalledTimes(2);
  });

  it("loads the new month when week navigation crosses the month boundary", async () => {
    const app = mount({ desktop: true, monthFetch: async () => response(payload) });
    await app.ready();
    app.monthFetch.mockResolvedValueOnce(response({ calendars: owned, events: [event("december", "2026-12-03")] }));
    app.click("ty-next-week");
    await app.ready();
    await vi.waitFor(() => expect(cell(app, "2026-12-03").dataset.hasEvents).toBe("true"));
    expect(app.monthFetch).toHaveBeenCalledTimes(2);
    const url = new URL(app.monthFetch.mock.calls[1]![0], app.page.window.location.origin);
    expect(url.searchParams.get("from")).toBe(local("2026-11-30", "00:00"));
    expect(url.searchParams.get("to")).toBe(local("2027-01-02", "00:00"));
  });

  it.each(["http", "invalid"])("falls back to the loaded week after a %s failure", async kind => {
    const app = mount({
      desktop: true, fetch: async () => response(payload),
      monthFetch: async () => kind === "http" ? response({}, false) : response({ events: [] }),
    });
    await app.ready();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(cell(app, "2026-11-12").dataset.loaded).toBe("false");
    expect(cell(app, "2026-11-27").dataset.hasEvents).toBe("true");
    expect(app.get("ty-retry").hidden).toBe(true);
    expect(app.get("ty-selected-total").textContent).toBe("1");
    expect(app.get("ty-agenda-status").hidden).toBe(true);
  });

  it("times out after 15 seconds and cannot resurrect a late month result", async () => {
    const pending = deferred<ResponseLike>();
    const app = mount({ desktop: true, fetch: async () => response(payload), monthFetch: () => pending.promise });
    await app.ready();
    expect(app.timeoutCallbacks).toHaveLength(3);
    app.timeoutCallbacks[2]!();
    await vi.waitFor(() => expect(app.monthFetch.mock.calls[0]![1]?.signal?.aborted).toBe(true));
    pending.resolve(response(payload));
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(cell(app, "2026-11-12").dataset.loaded).toBe("false");
    expect(cell(app, "2026-11-27").dataset.hasEvents).toBe("true");
  });

  it("disposes the month request and prevents resize reads after the page leaves", async () => {
    const pending = deferred<ResponseLike>();
    const app = mount({ desktop: true, monthFetch: () => pending.promise });
    await app.ready();
    app.page.window.dispatchEvent(new app.page.window.PageTransitionEvent("pagehide", { persisted: false }));
    expect(app.monthFetch.mock.calls[0]![1]?.signal?.aborted).toBe(true);
    app.setDesktop(true);
    expect(app.monthFetch).toHaveBeenCalledTimes(1);
    pending.resolve(response(payload));
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(cell(app, "2026-11-12").dataset.loaded).toBe("false");
  });

  it("refreshes a previously loaded month on a resumed-page signal", async () => {
    const app = mount({ desktop: true, monthFetch: async () => response(empty()) });
    await app.ready();
    await vi.waitFor(() => expect(cell(app, "2026-11-12").dataset.loaded).toBe("true"));
    app.monthFetch.mockResolvedValueOnce(response(payload));
    app.page.window.dispatchEvent(new app.page.window.Event("online"));
    await vi.waitFor(() => expect(cell(app, "2026-11-12").dataset.hasEvents).toBe("true"));
    expect(app.monthFetch).toHaveBeenCalledTimes(2);
    expect(app.fetch).toHaveBeenCalledTimes(2);
    expect(app.nextFetch).toHaveBeenCalledTimes(2);
  });
  it("queues one resumed-month refresh without aborting an active month request", async () => {
    const pending = deferred<ResponseLike>();
    const app = mount({ desktop: true, monthFetch: () => pending.promise });
    await app.ready();
    app.monthFetch.mockResolvedValueOnce(response(payload));
    app.page.window.dispatchEvent(new app.page.window.Event("online"));
    app.page.window.dispatchEvent(new app.page.window.Event("focus"));
    app.document.dispatchEvent(new app.page.window.Event("visibilitychange"));
    await vi.waitFor(() => expect(app.fetch).toHaveBeenCalledTimes(2));
    await app.ready();
    expect(app.monthFetch).toHaveBeenCalledTimes(1);
    expect(app.monthFetch.mock.calls[0]![1]?.signal?.aborted).toBe(false);
    pending.resolve(response(empty()));
    await vi.waitFor(() => expect(cell(app, "2026-11-12").dataset.hasEvents).toBe("true"));
    expect(app.monthFetch).toHaveBeenCalledTimes(2);
    expect(app.fetch).toHaveBeenCalledTimes(2);
    expect(app.nextFetch).toHaveBeenCalledTimes(2);
  });

  it.each(["0001-01-08", "9999-12-04"])("keeps supported boundary dates usable without an invalid month request: %s", async date => {
    const app = mount({ desktop: true, date });
    await app.ready();
    expect(app.monthFetch).not.toHaveBeenCalled();
    expect(app.get("ty-calendar-link").getAttribute("href")).toBe("/app?date=" + date);
    expect(app.get("ty-month-days").querySelectorAll("button").length).toBeGreaterThan(0);
  });

});
describe("home desktop board scrolling", () => {
  it.each([
    { key: "ArrowRight", date: "2026-11-28", left: 500, expectedScroll: 350 },
    { key: "ArrowLeft", date: "2026-11-26", left: 20, expectedScroll: 20 },
  ])("reveals $date only inside the board while retaining keyboard focus and page scroll", async ({ key, date, left, expectedScroll }) => {
    const app = mount({ desktop: true });
    await app.ready();
    const strip = app.document.querySelector<HTMLElement>(".ty-week-scroll")!;
    Object.defineProperty(strip, "clientWidth", { value: 250 });
    Object.defineProperty(strip, "scrollWidth", { value: 900 });
    strip.scrollLeft = 100;
    app.document.documentElement.scrollTop = 320;
    const input = app.get("ty-search-input") as HTMLInputElement;
    input.value = "复诊计划"; input.setSelectionRange(1, 3);
    const rectangle = (x: number, width: number): DOMRect => ({ x, y: 0, width, height: 100, left: x, right: x + width, top: 0, bottom: 100, toJSON: () => ({}) });
    vi.spyOn(app.page.window.HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return this === strip ? rectangle(100, 250) : this.dataset.date === date ? rectangle(left, 100) : rectangle(100, 0);
    });
    app.dayButton("2026-11-27").focus();
    app.press(key, {}, app.document.activeElement!);
    expect(app.document.activeElement).toBe(app.dayButton(date));
    expect(app.dayButton(date).getAttribute("aria-pressed")).toBe("true");
    expect(strip.scrollLeft).toBe(expectedScroll);
    expect(app.document.documentElement.scrollTop).toBe(320);
    expect([input.selectionStart, input.selectionEnd]).toEqual([1, 3]);
    expect(app.fetch).toHaveBeenCalledTimes(1);
  });

  it("keeps native desktop panning available and suppresses its click without changing week, including at an edge", async () => {
    const app = mount({ desktop: true });
    await app.ready();
    const strip = app.document.querySelector<HTMLElement>(".ty-week-scroll")!;
    Object.defineProperty(strip, "clientWidth", { value: 250 });
    Object.defineProperty(strip, "scrollWidth", { value: 900 });
    const pointer = (type: string, x: number) => {
      const event = new app.page.window.MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: 40 });
      Object.defineProperty(event, "pointerId", { value: 1 });
      strip.dispatchEvent(event);
      return event;
    };
    for (const initialScroll of [100, 650]) {
      strip.scrollLeft = initialScroll;
      pointer("pointerdown", 220);
      expect(pointer("pointerup", 100).defaultPrevented).toBe(false);
      const click = new app.page.window.MouseEvent("click", { bubbles: true, cancelable: true });
      app.dayButton("2026-11-25").dispatchEvent(click);
      expect(click.defaultPrevented).toBe(true);
      expect(app.get("ty-calendar-link").getAttribute("href")).toBe("/app?date=2026-11-27");
      expect(strip.scrollLeft).toBe(initialScroll);
    }
    expect(app.fetch).toHaveBeenCalledTimes(1);
    app.click("ty-next-week");
    await app.ready();
    expect(app.get("ty-calendar-link").getAttribute("href")).toBe("/app?date=2026-12-04");
    expect(app.fetch).toHaveBeenCalledTimes(2);
  });
});

describe("adaptive week-board preview count", () => {
  const payload = { calendars: owned, events: Array.from({ length: 6 }, (_, i) => event("preview-" + i, "2026-11-27")) };

  it("reduces only previews on resize and reports the exact remainder without rereading data", async () => {
    const app = mount({ desktop: true, fetch: async () => response(payload) });
    await app.ready();
    await vi.waitFor(() => expect(app.monthFetch).toHaveBeenCalledTimes(1));
    const day = app.dayButton("2026-11-27");
    expect(day.querySelectorAll(".ty-board-event")).toHaveLength(4);
    expect(day.querySelector(".ty-board-more")?.textContent).toBe("还有 2 项");
    const originalItem = app.get("ty-event-list").firstElementChild;
    day.focus();
    app.document.documentElement.scrollTop = 320;
    const strip = app.document.querySelector<HTMLElement>(".ty-week-scroll")!;
    strip.scrollLeft = 140;
    app.get("tangyou-home").style.setProperty("--ty-board-limit", "2");
    app.page.window.dispatchEvent(new app.page.window.Event("resize"));
    const resizedDay = app.dayButton("2026-11-27");
    expect(resizedDay.querySelectorAll(".ty-board-event")).toHaveLength(2);
    expect(resizedDay.querySelector(".ty-board-more")?.textContent).toBe("还有 4 项");
    expect(resizedDay.getAttribute("aria-label")).toContain("6 项");
    expect(app.get("ty-event-list").children).toHaveLength(6);
    expect(app.get("ty-event-list").firstElementChild).toBe(originalItem);
    expect(app.get("ty-selected-total").textContent).toBe("6");
    expect(app.get("ty-week-total").textContent).toBe("6");
    expect(app.document.activeElement).toBe(resizedDay);
    expect(app.document.documentElement.scrollTop).toBe(320);
    expect(strip.scrollLeft).toBe(140);
    const input = app.get("ty-search-input") as HTMLInputElement;
    input.focus(); input.value = "中文输入"; input.setSelectionRange(1, 3);
    input.dispatchEvent(new app.page.window.CompositionEvent("compositionstart", { bubbles: true }));
    app.page.window.dispatchEvent(new app.page.window.Event("resize"));
    expect(app.document.activeElement).toBe(input);
    expect(input.value).toBe("中文输入");
    expect([input.selectionStart, input.selectionEnd]).toEqual([1, 3]);
    expect(app.fetch).toHaveBeenCalledTimes(1);
    expect(app.nextFetch).toHaveBeenCalledTimes(1);
    expect(app.monthFetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    { requested: "1", limit: 1 }, { requested: "0", limit: 1 },
    { requested: "5", limit: 4 }, { requested: "invalid", limit: 4 },
  ])("bounds the layout-provided limit $requested to $limit on a reading-size change", async ({ requested, limit }) => {
    const app = mount({ fetch: async () => response(payload) });
    await app.ready();
    app.get("tangyou-home").style.setProperty("--ty-board-limit", requested);
    app.page.window.dispatchEvent(new app.page.window.CustomEvent("bwc:reading-change"));
    const day = app.dayButton("2026-11-27");
    expect(day.querySelectorAll(".ty-board-event")).toHaveLength(limit);
    expect(day.querySelector(".ty-board-more")?.textContent).toBe("还有 " + (6 - limit) + " 项");
    expect(app.get("ty-event-list").children).toHaveLength(6);
    expect(app.fetch).toHaveBeenCalledTimes(1);
    expect(app.nextFetch).toHaveBeenCalledTimes(1);
  });
});

describe("Tangyou layout branding and transition splash", () => {
  const layoutPath = fileURLToPath(new URL("../src/views/layout.ejs", import.meta.url));
  const layoutTemplate = readFileSync(layoutPath, "utf8");
  const renderLayout = (overrides: Record<string, unknown> = {}) =>
    ejs.render(layoutTemplate, {
      title: "首页",
      body: "<div id='body'></div>",
      currentPath: "/app/home",
      currentUser: { id: "u1", email: "u@example.com", displayName: "王叔叔", isAdmin: false },
      user: { id: "u1", email: "u@example.com", displayName: "王叔叔", isAdmin: false },
      csrfToken: "tok",
      assetVersion: "vtest",
      siteName: "ByWave-Calendar",
      siteLogoUrl: null,
      registrationOpen: true,
      currentLocale: "zh-CN",
      flash: null,
      t: (key: string) => copy[key] ?? key,
      ...overrides,
    }, { filename: layoutPath });

  it("renders Tangyou title, leaf favicon, and Tangyou boot splash inside /app shell", () => {
    const html = renderLayout();
    expect(html).toContain("<title>首页 · 糖友日历</title>");
    expect(html).toContain('href="/static/tangyou-favicon.svg?v=vtest"');
    expect(html).toContain('class="bwc-boot-splash__ty-mark"');
    expect(html).toContain('<div class="bwc-boot-splash__name">糖友日历</div>');
    expect(html).toContain('<div class="bwc-boot-splash__msg" id="bwc-boot-splash-msg">计划 · 提醒 · 回顾</div>');
    expect(html).not.toContain("<title>首页 · ByWave-Calendar</title>");
    expect(html).not.toContain("ByWave-Calendar");
  });

  it("preserves default ByWave branding outside the Tangyou shell", () => {
    const html = renderLayout({ currentPath: "/", currentUser: null, user: null });
    expect(html).toContain("<title>首页 · ByWave-Calendar</title>");
    expect(html).toContain('href="/static/favicon.svg?v=vtest"');
    expect(html).toContain('<div class="bwc-boot-splash__name">ByWave-Calendar</div>');
    expect(html).not.toContain('class="bwc-boot-splash__ty-mark"');
  });
});