import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

const sourcePath = fileURLToPath(new URL("../src/public/calendar-app.js", import.meta.url));
const source = readFileSync(sourcePath, "utf8");
function section(start: string, end: string) {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from);
  if (from < 0 || to < 0) throw new Error("Production deep-link section is missing");
  return source.slice(from, to);
}
const existing = section("  async function openExistingEvent(", '\n  cal.on("clickEvent"');
const deepLink = section("  (async function openDeepLinkedEvent()", "\n  function parseEmails");
const dateHelpers = section("  function pad(n)", "\n  const allDayCheckbox");
const occurrenceRef = section("  function occurrenceRefIso(", "\n  function openEventModal");
const modalIdentity = section("  function openEventModal(", '    if (payload.calendarId)');

type EventRow = {
  id: string; calendarId: string; summary: string; startsAt: string; endsAt: string;
  updatedAt: string; allDay: boolean; rrule: string | null; deletedAt?: string;
};
type Opened = {
  id: string; calendarId: string; startsAt: string | Date; endsAt: string | Date;
  canonicalRecurrenceId?: string; masterStartsAt: string; allDay: boolean;
};
type ResponseLike = { ok: boolean; json(): Promise<unknown> };
type Fetcher = (url: string, options: RequestInit) => Promise<ResponseLike>;
const response = (body: unknown, ok = true): ResponseLike => ({ ok, async json() { return body; } });
const master: EventRow = {
  id: "event-1", calendarId: "calendar-1", summary: "Actual event",
  startsAt: "2026-11-01T08:00:00.000Z", endsAt: "2026-11-01T09:00:00.000Z",
  updatedAt: "2026-11-20T09:00:00.000Z", allDay: false, rrule: "FREQ=DAILY",
};
const occurrence: EventRow = {
  ...master, startsAt: "2026-11-28T08:00:00.000Z", endsAt: "2026-11-28T09:00:00.000Z",
};
const windowBody = (event: EventRow = occurrence) => ({ calendars: [{ id: "calendar-1" }], events: [event] });
const pages: JSDOM[] = [];
afterEach(() => {
  for (const page of pages.splice(0)) page.window.close();
  vi.useRealTimers();
});

function mount(options: {
  params?: Record<string, string | undefined>;
  fetcher?: Fetcher;
  event?: EventRow;
  fresh?: EventRow;
  modalOpen?: boolean;
  demo?: object;
} = {}) {
  const event = options.event ?? occurrence;
  const params = new URLSearchParams({
    date: "2026-11-28", event: event.id, cal: event.calendarId, keep: "yes",
    occurrenceStart: event.startsAt, occurrenceEnd: event.endsAt,
  });
  for (const [key, value] of Object.entries(options.params ?? {})) {
    if (value === undefined) params.delete(key); else params.set(key, value);
  }
  const page = new JSDOM('<!doctype html><body><form id="form-event"><input name="id"></form><div id="other-dialog"></div></body>', {
    url: "https://calendar.test/app?" + params + "#anchor",
    runScripts: "outside-only", pretendToBeVisual: true,
  });
  pages.push(page);
  const opened: Opened[] = [];
  const fetcher = vi.fn<Fetcher>(options.fetcher ?? (async (url) =>
    response(url.startsWith("/api/events?") ? windowBody(event) : [options.fresh ?? master])));
  const bridge = page.window as unknown as {
    fetch: Fetcher; recordPayload(payload: Opened): void; linkDone: Promise<void>;
    bwc: { dialogs: { top(): Element | null } };
  };
  bridge.fetch = fetcher;
  bridge.recordPayload = (payload) => opened.push(payload);
  bridge.bwc = { dialogs: { top: () => options.modalOpen ? page.window.document.getElementById("other-dialog") : null } };
  // Execute the shipped link/editor functions and the real form-identity
  // setup. Only unrelated form rendering and network transport are replaced.
  page.window.eval(
    (options.demo ? readFileSync(new URL("../src/public/tangyou-dates.js", import.meta.url), "utf8") : "") +
    "const demo = " + JSON.stringify(options.demo ?? null) + ";\n" +
    'const $ = selector => document.querySelector(selector);\n' +
    'const fetchOpts = (extra = {}) => Object.assign({credentials:"same-origin",headers:{"X-CSRF-Token":"test","X-BWC-Account":"account-1"}},extra);\n' +
    dateHelpers + occurrenceRef + modalIdentity + "window.recordPayload(payload);\n}\n" +
    existing + "\nwindow.linkDone = " + deepLink,
  );
  return {
    page, fetcher, opened, done: bridge.linkDone,
    form: page.window.document.getElementById("form-event") as HTMLFormElement,
  };
}

describe("home event deep links preserve the verified occurrence", () => {
  it("opens only published guest occurrences in the shared modal without requesting private events", async () => {
    const start = Date.parse(occurrence.startsAt);
    const demo = { calendars: [{ id: "demo-calendar", timezone: "Asia/Shanghai" }],
      series: [{ id: "morning", summary: "晨间生活记录", starts: [start], duration: 600000 }] };
    for (const time of [start, start + 1]) {
      const link = mount({ demo, params: { event: "morning~" + time, cal: undefined,
        occurrenceStart: undefined, occurrenceEnd: undefined } });
      await link.done;
      expect(link.fetcher).not.toHaveBeenCalled();
      expect(link.opened).toHaveLength(time === start ? 1 : 0);
      if (time === start) expect(link.opened[0]).toMatchObject({
        calendarId: "demo-calendar", summary: "晨间生活记录", startsAt: occurrence.startsAt,
      });
    }
  });
  it("keeps existing notification links and consumes only their own parameters", async () => {
    const m = mount({ params: { occurrenceStart: undefined, occurrenceEnd: undefined } });
    await m.done;
    expect(m.fetcher).toHaveBeenCalledTimes(1);
    expect(m.opened[0]?.startsAt).toBe(master.startsAt);
    expect(m.form.dataset.recurrenceId).toBe("");
    const url = new URL(m.page.window.location.href);
    expect(url.searchParams.get("date")).toBe("2026-11-28");
    expect(url.searchParams.get("keep")).toBe("yes");
    expect(url.hash).toBe("#anchor");
    expect(url.searchParams.has("event")).toBe(false);
    expect(url.searchParams.has("cal")).toBe(false);
  });

  it("verifies event, calendar and start, uses the server end, and preserves recurrence scope", async () => {
    const m = mount({ params: { occurrenceEnd: "2026-11-28T23:00:00.000Z" } });
    await m.done;
    expect(m.fetcher).toHaveBeenCalledTimes(2);
    const [url, options] = m.fetcher.mock.calls[0]!;
    const query = new URL(url, "https://calendar.test").searchParams;
    expect(query.get("from")).toBe("2026-11-27T08:00:00.000Z");
    expect(query.get("to")).toBe("2026-11-29T08:00:00.000Z");
    expect(query.get("calendarIds")).toBe("calendar-1");
    expect(options.credentials).toBe("same-origin");
    expect(options.cache).toBe("no-store");
    expect(options.signal).toBeDefined();
    expect(m.fetcher.mock.calls[1]![1].signal).toBe(options.signal);
    expect(m.opened[0]?.startsAt).toBe(occurrence.startsAt);
    expect(m.opened[0]?.endsAt).toBe(occurrence.endsAt);
    expect(m.form.dataset.recurrenceId).toBe(occurrence.startsAt);
    expect(m.form.dataset.seriesBase).toBe(master.startsAt);
    expect(m.form.dataset.hasRrule).toBe("1");
    const consumed = new URL(m.page.window.location.href);
    expect(consumed.searchParams.has("occurrenceStart")).toBe(false);
    expect(consumed.searchParams.has("occurrenceEnd")).toBe(false);
  });

  it("also verifies non-recurring events instead of substituting another date", async () => {
    const single = { ...occurrence, rrule: null };
    const m = mount({ event: single, fresh: single });
    await m.done;
    expect(m.opened).toHaveLength(1);
    expect(m.opened[0]?.startsAt).toBe(single.startsAt);
    expect(m.form.dataset.hasRrule).toBe("");
  });

  it.each([
    { occurrenceStart: undefined },
    { occurrenceEnd: undefined },
    { occurrenceStart: "invalid" },
    { occurrenceStart: "2026-02-30T08:00:00.000Z" },
    { occurrenceEnd: "2026-11-28T07:00:00.000Z" },
  ])("rejects invalid or partial instance parameters without opening the master: %j", async (params) => {
    const m = mount({ params });
    await m.done;
    expect(m.fetcher).not.toHaveBeenCalled();
    expect(m.opened).toHaveLength(0);
  });

  it.each([
    { id: "other-event" },
    { calendarId: "other-calendar" },
    { startsAt: "2026-11-29T08:00:00.000Z" },
    { deletedAt: "2026-11-27T12:00:00.000Z" },
  ])("does not open a different, moved or deleted instance: %j", async (change) => {
    const m = mount({ fetcher: async () => response(windowBody({ ...occurrence, ...change })) });
    await m.done;
    expect(m.fetcher).toHaveBeenCalledTimes(1);
    expect(m.opened).toHaveLength(0);
  });

  it("requires the calendar to remain visible and validates the response shape", async () => {
    for (const body of [
      { calendars: [], events: [occurrence] },
      { calendars: [{ id: "calendar-1" }], events: {} },
      { calendars: {}, events: [occurrence] },
    ]) {
      const m = mount({ fetcher: async () => response(body) });
      await m.done;
      expect(m.opened).toHaveLength(0);
      expect(m.fetcher).toHaveBeenCalledTimes(1);
    }
  });

  it("does not open after the master changed between the two reads", async () => {
    const m = mount({ fresh: { ...master, updatedAt: "2026-11-28T10:00:00.000Z" } });
    await m.done;
    expect(m.opened).toHaveLength(0);
  });

  it.each([
    ["America/Los_Angeles", "2026-11-29T00:00:00.000Z", 28, 480],
    ["Asia/Shanghai", "2026-11-28T23:59:59.999Z", 28, -480],
    ["America/Los_Angeles", "2026-11-30T00:00:00.000Z", 29, 480],
  ])("preserves all-day civil dates and canonical identity in %s", (zone, end, lastDay, offset) => {
    // A separate process actually switches timezone on Windows and in test
    // worker threads; changing process.env.TZ inside a worker is insufficient.
    const script = [
      "const fs=require('node:fs');const {JSDOM}=require('jsdom');",
      "const source=fs.readFileSync(process.argv[1],'utf8');",
      "function section(start,end){const a=source.indexOf(start),b=source.indexOf(end,a);if(a<0||b<0)throw Error('Missing production section');return source.slice(a,b);}",
      "const existing=section('  async function openExistingEvent(','\\n  cal.on(\"clickEvent\"');",
      "const deep=section('  (async function openDeepLinkedEvent()','\\n  function parseEmails');",
      "const helpers=section('  function pad(n)','\\n  const allDayCheckbox');",
      "const ref=section('  function occurrenceRefIso(','\\n  function openEventModal');",
      "const identity=section('  function openEventModal(','    if (payload.calendarId)');",
      "const e={id:'e',calendarId:'c',summary:'All day',allDay:true,rrule:'FREQ=DAILY',startsAt:'2026-11-28T00:00:00.000Z',endsAt:process.argv[2],updatedAt:'2026-11-20T09:00:00.000Z'};",
      "const p=new URLSearchParams({event:e.id,cal:e.calendarId,occurrenceStart:e.startsAt,occurrenceEnd:e.endsAt});",
      "const page=new JSDOM('<!doctype html><body><form id=\"form-event\"><input name=\"id\"></form></body>',{url:'https://calendar.test/app?'+p,runScripts:'outside-only'});",
      "const w=page.window;let opened;w.recordPayload=value=>{opened=value;};",
      "w.fetch=async url=>({ok:true,json:async()=>url.startsWith('/api/events?')?{calendars:[{id:'c'}],events:[e]}:[{...e,startsAt:'2026-11-01T00:00:00.000Z'}]});",
      "w.eval('const demo=null;const $=selector=>document.querySelector(selector);const fetchOpts=(x={})=>x;\\n'+helpers+ref+identity+'window.recordPayload(payload);\\n}\\n'+existing+'\\nwindow.linkDone = '+deep);",
      "w.linkDone.then(()=>{if(!opened)throw Error('Editor did not open');const start=new Date(opened.startsAt),end=new Date(opened.endsAt);",
      "process.stdout.write(JSON.stringify({startDay:start.getDate(),startHour:start.getHours(),endDay:end.getDate(),endHour:end.getHours(),offset:start.getTimezoneOffset(),identity:w.document.getElementById('form-event').dataset.recurrenceId}));page.window.close();}).catch(error=>{page.window.close();console.error(error);process.exitCode=1;});",
    ].join("\n");
    const result = JSON.parse(execFileSync(process.execPath, ["-e", script, sourcePath, String(end)], {
      encoding: "utf8", env: { ...process.env, TZ: String(zone) }, timeout: 10_000,
    })) as { startDay: number; startHour: number; endDay: number; endHour: number; offset: number; identity: string };
    expect(result.startDay).toBe(28);
    expect(result.startHour).toBe(0);
    expect(result.endDay).toBe(Number(lastDay));
    expect(result.endHour).toBe(23);
    expect(result.offset).toBe(offset);
    expect(result.identity).toBe("2026-11-28T00:00:00.000Z");
  });

  it("times out after 15 seconds and ignores a transport that resolves after abort", async () => {
    vi.useFakeTimers();
    let resolve!: (value: ResponseLike) => void;
    const pending = new Promise<ResponseLike>((done) => { resolve = done; });
    const m = mount({ fetcher: () => pending });
    const signal = m.fetcher.mock.calls[0]![1].signal;
    await vi.advanceTimersByTimeAsync(14999);
    expect(signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(signal?.aborted).toBe(true);
    resolve(response(windowBody()));
    await m.done;
    expect(m.opened).toHaveLength(0);
    expect(m.fetcher).toHaveBeenCalledTimes(1);
  });

  it.each(["pagehide", "bwc-account-changed"])("cancels on %s and ignores late data", async (name) => {
    let resolve!: (value: ResponseLike) => void;
    const pending = new Promise<ResponseLike>((done) => { resolve = done; });
    const m = mount({ fetcher: () => pending });
    m.page.window.dispatchEvent(new m.page.window.Event(name));
    expect(m.fetcher.mock.calls[0]![1].signal?.aborted).toBe(true);
    resolve(response(windowBody()));
    await m.done;
    expect(m.opened).toHaveLength(0);
  });

  it("keeps a form opened by the user while the link was loading", async () => {
    const m = mount({ modalOpen: true });
    await m.done;
    expect(m.opened).toHaveLength(0);
  });

  it("leaves the date view on denied reads instead of opening a series editor", async () => {
    const m = mount({ fetcher: async () => response({ error: "not_found" }, false) });
    await m.done;
    expect(m.opened).toHaveLength(0);
  });
});
