import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

type EventRow = {
  id: string; calendarId: string; summary?: string;
  startsAt: string; endsAt: string; allDay?: boolean; deletedAt?: string | null;
};
type Dates = {
  parseDateKey(value: unknown): Date | null;
  dateKey(value: Date | null): string;
  addDays(value: Date | null, days: number): Date | null;
  weekStart(value: Date | null): Date | null;
  eventsForDay(events: unknown, date: Date | null): EventRow[];
  eventsForWeek(events: unknown, start: Date | null): EventRow[];
  eventWindow(event: unknown): { start: number; end: number; first: string } | null;
};

const sourcePath = resolve("src/public/tangyou-dates.js");
const source = readFileSync(sourcePath, "utf8");
const context: { window: { BWC_TANGYOU_DATES?: Dates } } = { window: {} };
runInNewContext(source, context, { filename: sourcePath });
const dates = context.window.BWC_TANGYOU_DATES!;
const day = (key: string) => dates.parseDateKey(key)!;
const ids = (rows: EventRow[]) => Array.from(rows, row => row.id);
const event = (id: string, startsAt: string, endsAt: string, extra: Partial<EventRow> = {}): EventRow => ({
  id, calendarId: "calendar-1", summary: id, startsAt, endsAt, ...extra,
});
const local = (key: string, hours = 0, minutes = 0) => {
  const value = day(key);
  value.setHours(hours, minutes, 0, 0);
  return value.toISOString();
};

describe("date-only navigation", () => {
  it("parses a real civil date at local noon and round-trips early years", () => {
    for (const value of ["2024-02-29", "2026-12-31", "0001-01-01", "0099-06-03"]) {
      const parsed = day(value);
      expect(parsed.getHours()).toBe(12);
      expect(parsed.getMinutes()).toBe(0);
      expect(dates.dateKey(parsed)).toBe(value);
    }
  });

  it.each(["2026-02-29", "2026-02-31", "2026-04-31", "2026-13-01", "2026-00-01", "2026-01-00", "2026-1-02", "0000-01-01", "2026-11-27T00:00:00Z", " 2026-11-27", "", null, 20261127])("rejects invalid or non-date-only input %s", value => {
    expect(dates.parseDateKey(value)).toBeNull();
  });

  it("moves by civil days across months and years without mutating the input", () => {
    const original = day("2026-12-31");
    expect(dates.dateKey(dates.addDays(original, 1))).toBe("2027-01-01");
    expect(dates.dateKey(dates.addDays(day("2024-03-01"), -1))).toBe("2024-02-29");
    expect(dates.dateKey(original)).toBe("2026-12-31");
    expect(dates.addDays(original, 0.5)).toBeNull();
    expect(dates.addDays(new Date(NaN), 1)).toBeNull();
    expect(dates.dateKey(null)).toBe("");
  });

  it("uses Monday as the first day, including when selected date is Sunday", () => {
    expect(dates.dateKey(dates.weekStart(day("2026-11-23")))).toBe("2026-11-23");
    expect(dates.dateKey(dates.weekStart(day("2026-11-29")))).toBe("2026-11-23");
    expect(dates.weekStart(null)).toBeNull();
  });
});

describe("real event day grouping", () => {
  it("handles both supported all-day endings without adding a phantom next day", () => {
    const rows = [
      event("web", "2026-11-27T00:00:00.000Z", "2026-11-27T23:59:59.999Z", { allDay: true }),
      event("import", "2026-11-27T00:00:00.000Z", "2026-11-28T00:00:00.000Z", { allDay: true }),
    ];
    expect(ids(dates.eventsForDay(rows, day("2026-11-27"))).sort()).toEqual(["import", "web"]);
    expect(dates.eventsForDay(rows, day("2026-11-26"))).toHaveLength(0);
    expect(dates.eventsForDay(rows, day("2026-11-28"))).toHaveLength(0);
  });

  it("keeps multi-day all-day events on each covered day and clamps legacy zero-length rows", () => {
    const rows = [
      event("multi", "2026-11-26T00:00:00Z", "2026-11-29T00:00:00Z", { allDay: true }),
      event("legacy", "2026-11-27T00:00:00Z", "2026-11-27T00:00:00Z", { allDay: true }),
    ];
    expect(ids(dates.eventsForDay(rows, day("2026-11-26")))).toEqual(["multi"]);
    expect(ids(dates.eventsForDay(rows, day("2026-11-27")))).toEqual(["multi", "legacy"]);
    expect(ids(dates.eventsForDay(rows, day("2026-11-28")))).toEqual(["multi"]);
    expect(dates.eventsForDay(rows, day("2026-11-29"))).toHaveLength(0);
  });

  it("excludes a previous timed event ending at midnight but includes an instantaneous event there", () => {
    const rows = [
      event("previous", local("2026-11-26", 23), local("2026-11-27")),
      event("point", local("2026-11-27"), local("2026-11-27")),
      event("next", local("2026-11-28"), local("2026-11-28", 1)),
    ];
    expect(ids(dates.eventsForDay(rows, day("2026-11-27")))).toEqual(["point"]);
  });

  it("places a timed overnight event on both local dates after ISO serialization", () => {
    const rows = [event("overnight", local("2026-11-27", 23, 30), local("2026-11-28", 0, 30))];
    expect(ids(dates.eventsForDay(rows, day("2026-11-27")))).toEqual(["overnight"]);
    expect(ids(dates.eventsForDay(rows, day("2026-11-28")))).toEqual(["overnight"]);
    expect(dates.eventsForDay(rows, day("2026-11-29"))).toHaveLength(0);
  });

  it("excludes soft-deleted and malformed events without interpreting elapsed time as cancellation", () => {
    const rows = [
      event("past", local("2020-11-27", 9), local("2020-11-27", 10)),
      event("deleted", local("2020-11-27", 9), local("2020-11-27", 10), { deletedAt: "2020-11-27T12:00:00Z" }),
      event("invalid", "bad date", "bad date"),
      event("reversed", local("2020-11-27", 10), local("2020-11-27", 9)),
    ];
    expect(ids(dates.eventsForDay(rows, day("2020-11-27")))).toEqual(["past"]);
    expect(dates.eventsForDay([null, undefined], day("2020-11-27"))).toHaveLength(0);
    expect(dates.eventsForDay(null, day("2020-11-27"))).toHaveLength(0);
    expect(dates.eventsForDay(rows, null)).toHaveLength(0);
  });
});

describe("weekly occurrence count and ordering", () => {
  it("counts each recurrence once, preserves different instances and calendars, and never mutates input", () => {
    const first = event("series", local("2026-11-23", 9), local("2026-11-23", 10));
    const second = event("series", local("2026-11-25", 9), local("2026-11-25", 10));
    const shared = { ...first, calendarId: "calendar-2" };
    const multi = event("multi", "2026-11-26T00:00:00Z", "2026-11-29T00:00:00Z", { allDay: true });
    const rows = [
      second, multi, first, { ...first }, shared,
      event("before", local("2026-11-22", 9), local("2026-11-23")),
      event("after", local("2026-11-30"), local("2026-11-30", 1)),
    ];
    const snapshot = JSON.stringify(rows);
    const selected = dates.eventsForWeek(rows, day("2026-11-23"));
    expect(selected).toHaveLength(4);
    expect(ids(selected)).toEqual(["series", "series", "series", "multi"]);
    expect(selected[0]).toBe(first);
    expect(selected[1]).toBe(shared);
    expect(selected[2]).toBe(second);
    expect(JSON.stringify(rows)).toBe(snapshot);
    expect(dates.eventsForWeek(rows, null)).toHaveLength(0);
  });

  it("orders all-day before timed events starting on the same displayed date", () => {
    const rows = [
      event("late", local("2026-11-27", 14), local("2026-11-27", 15)),
      event("all", "2026-11-27T00:00:00Z", "2026-11-28T00:00:00Z", { allDay: true }),
      event("early", local("2026-11-27", 8), local("2026-11-27", 9)),
    ];
    expect(ids(dates.eventsForDay(rows, day("2026-11-27")))).toEqual(["all", "early", "late"]);
  });
});

describe("actual timezone boundaries", () => {
  it.each([
    ["Asia/Shanghai", "2026-11-26T17:30:00Z", "2026-11-27"],
    ["America/Los_Angeles", "2026-11-27T02:30:00Z", "2026-11-26"],
  ])("groups UTC timestamps by local date in %s while keeping all-day dates unchanged", (zone, timestamp, expectedDay) => {
    // Isolated Node processes make timezone tests deterministic on Windows and
    // on Vitest worker threads, where changing process.env.TZ in-place is unsafe.
    const script = `
      const fs = require('node:fs');
      const vm = require('node:vm');
      const ctx = { window: {} };
      vm.runInNewContext(fs.readFileSync(process.argv[1], 'utf8'), ctx);
      const d = ctx.window.BWC_TANGYOU_DATES;
      const e = { id: 'timed', calendarId: 'c', startsAt: process.argv[2], endsAt: process.argv[2] };
      const all = { id: 'all', calendarId: 'c', allDay: true, startsAt: '2026-11-27T00:00:00Z', endsAt: '2026-11-28T00:00:00Z' };
      const before = d.parseDateKey('2026-03-07');
      const after = d.addDays(before, 2);
      process.stdout.write(JSON.stringify({
        timed: ['2026-11-26', '2026-11-27'].filter(k => d.eventsForDay([e], d.parseDateKey(k)).length),
        all: ['2026-11-26', '2026-11-27', '2026-11-28'].filter(k => d.eventsForDay([all], d.parseDateKey(k)).length),
        moved: d.dateKey(after), hour: after.getHours(),
        elapsed: (after.getTime() - before.getTime()) / 3600000
      }));
    `;
    const result = JSON.parse(execFileSync(process.execPath, ["-e", script, sourcePath, timestamp], {
      encoding: "utf8", env: { ...process.env, TZ: zone }, timeout: 10_000,
    })) as { timed: string[]; all: string[]; moved: string; hour: number; elapsed: number };
    expect(result.timed).toEqual([expectedDay]);
    expect(result.all).toEqual(["2026-11-27"]);
    expect(result.moved).toBe("2026-03-09");
    expect(result.hour).toBe(12);
    expect(result.elapsed).toBe(zone === "America/Los_Angeles" ? 47 : 48);
  });
});


describe("event status windows use the same civil-day semantics", () => {
  it("keeps timed and instantaneous bounds unchanged and rejects invalid or deleted rows", () => {
    const timed = event("timed", "2026-11-28T08:30:00.000Z", "2026-11-28T09:00:00.000Z");
    expect(dates.eventWindow(timed)).toMatchObject({
      start: Date.parse(timed.startsAt), end: Date.parse(timed.endsAt),
    });
    const point = event("point", timed.startsAt, timed.startsAt);
    expect(dates.eventWindow(point)?.start).toBe(dates.eventWindow(point)?.end);
    expect(dates.eventWindow({ ...timed, deletedAt: timed.endsAt })).toBeNull();
    expect(dates.eventWindow({ ...timed, endsAt: "invalid" })).toBeNull();
    expect(dates.eventWindow({ ...timed, endsAt: "2026-11-27T09:00:00Z" })).toBeNull();
    expect(dates.eventWindow(null)).toBeNull();
  });

  const statusInZone = (zone: string, start: string, end: string) => {
    const script = [
      "const fs=require('node:fs'),vm=require('node:vm');",
      "const ctx={window:{}};vm.runInNewContext(fs.readFileSync(process.argv[1],'utf8'),ctx);",
      "const d=ctx.window.BWC_TANGYOU_DATES;",
      "const e={id:'all',calendarId:'c',allDay:true,startsAt:process.argv[2],endsAt:process.argv[3]};",
      "const span=d.eventWindow(e),start=new Date(span.start),end=new Date(span.end);",
      "process.stdout.write(JSON.stringify({first:span.first,start:start.toISOString(),end:end.toISOString(),",
      "startDay:d.dateKey(start),endDay:d.dateKey(end),startHour:start.getHours(),endHour:end.getHours(),",
      "elapsed:(span.end-span.start)/3600000,startOffset:start.getTimezoneOffset(),endOffset:end.getTimezoneOffset()}));",
    ].join("\n");
    return JSON.parse(execFileSync(process.execPath, ["-e", script, sourcePath, start, end], {
      encoding: "utf8", env: { ...process.env, TZ: zone }, timeout: 10_000,
    })) as {
      first: string; start: string; end: string; startDay: string; endDay: string;
      startHour: number; endHour: number; elapsed: number; startOffset: number; endOffset: number;
    };
  };

  it.each([
    ["Asia/Shanghai", "2026-11-29T00:00:00.000Z", "2026-11-27T16:00:00.000Z", "2026-11-28T16:00:00.000Z", -480],
    ["Asia/Shanghai", "2026-11-28T23:59:59.999Z", "2026-11-27T16:00:00.000Z", "2026-11-28T16:00:00.000Z", -480],
    ["America/Los_Angeles", "2026-11-29T00:00:00.000Z", "2026-11-28T08:00:00.000Z", "2026-11-29T08:00:00.000Z", 480],
    ["America/Los_Angeles", "2026-11-28T23:59:59.999Z", "2026-11-28T08:00:00.000Z", "2026-11-29T08:00:00.000Z", 480],
  ])("uses local midnight through next midnight for UTC all-day dates in %s (%s)", (zone, storedEnd, expectedStart, expectedEnd, offset) => {
    const result = statusInZone(String(zone), "2026-11-28T00:00:00.000Z", String(storedEnd));
    expect(result.first).toBe("2026-11-28");
    expect(result.startDay).toBe("2026-11-28");
    expect(result.endDay).toBe("2026-11-29");
    expect(result.startHour).toBe(0);
    expect(result.endHour).toBe(0);
    expect(result.start).toBe(expectedStart);
    expect(result.end).toBe(expectedEnd);
    expect(result.startOffset).toBe(offset);
    expect(result.elapsed).toBe(24);
  });

  it.each([
    ["2026-03-08", "2026-03-09", "2026-03-08T08:00:00.000Z", "2026-03-09T07:00:00.000Z", 23, 480, 420],
    ["2026-11-01", "2026-11-02", "2026-11-01T07:00:00.000Z", "2026-11-02T08:00:00.000Z", 25, 420, 480],
  ])("uses a civil day of %s through %s across daylight-saving transitions", (firstDay, nextDay, expectedStart, expectedEnd, hours, firstOffset, endOffset) => {
    const result = statusInZone("America/Los_Angeles", firstDay + "T00:00:00.000Z", nextDay + "T00:00:00.000Z");
    expect(result.first).toBe(firstDay);
    expect(result.startDay).toBe(firstDay);
    expect(result.endDay).toBe(nextDay);
    expect(result.startHour).toBe(0);
    expect(result.endHour).toBe(0);
    expect(result.start).toBe(expectedStart);
    expect(result.end).toBe(expectedEnd);
    expect(result.elapsed).toBe(hours);
    expect(result.startOffset).toBe(firstOffset);
    expect(result.endOffset).toBe(endOffset);
  });

  it("keeps legacy zero-length all-day rows on their single civil day", () => {
    const result = statusInZone("America/Los_Angeles", "2026-11-28T00:00:00.000Z", "2026-11-28T00:00:00.000Z");
    expect(result.first).toBe("2026-11-28");
    expect(result.startDay).toBe("2026-11-28");
    expect(result.endDay).toBe("2026-11-29");
    expect(result.elapsed).toBe(24);
  });
});
