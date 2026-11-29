import { beforeAll, describe, expect, it } from "vitest";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { parseEvents } from "../src/lib/ical.js";

type Event = {
  uid: string; title: string; description?: string; start: string; end: string;
  allDay?: boolean; rrule?: string | null; source: string; confirmation: string; reviewRequired?: boolean;
};
type Plan = {
  schemaVersion: string; planId: string; planName: string; version: number; generatedAt: string;
  owner: { displayName: string }; period: { startDate: string; endDate: string; kind: string };
  timezone: string; profile: { fictional: boolean }; events: Event[]; safetyNotice: string;
};
type Report = {
  valid: boolean; errors: { code: string; message: string }[]; warnings: { code: string }[];
  counts: { masters: number; recurring: number; oneOff: number; occurrences: number; byDay: Record<string, number>; byMonth: Record<string, number>; byYear: Record<string, number> };
  conflicts: { uids: string[] }[]; conflictCount: number; semanticDuplicateCount: number;
};
let validatePlan: (plan: unknown, options?: unknown) => Report;
let buildIcs: (plan: unknown) => string;
let buildSummary: (plan: unknown, report?: Report) => string;
beforeAll(async () => {
  const module = await import(pathToFileURL(resolve("skills/tangyou-skill/scripts/plan-tools.mjs")).href);
  validatePlan = module.validatePlan;
  buildIcs = module.buildIcs;
  buildSummary = module.buildSummary;
});
const event = (overrides: Partial<Event> = {}): Event => ({
  uid: "stable-event-1@tangyou.example", title: "家庭采购",
  start: "2026-11-01T02:00:00.000Z", end: "2026-11-01T02:30:00.000Z",
  source: "assistant_suggestion", confirmation: "confirmed", reviewRequired: false, ...overrides,
});
const plan = (events: Event[] = [event()]): Plan => ({
  schemaVersion: "1.0", planId: "stable-family-plan", planName: "虚构人物生活演示", version: 3,
  generatedAt: "2026-11-29T10:20:00.000Z", owner: { displayName: "王叔叔（虚构）" },
  period: { startDate: "2026-11-01", endDate: "2026-11-30", kind: "month" },
  timezone: "Asia/Shanghai", profile: { fictional: true }, events,
  safetyNotice: "人物与安排均为虚构，仅用于界面演示。",
});
const codes = (value: unknown) => validatePlan(value).errors.map(error => error.code);

describe("Tangyou plan validation and deterministic export", () => {
  it("groups an early-morning UTC recurrence into the correct Shanghai dates", () => {
    const candidate = plan([event({
      start: "2026-10-31T23:30:00.000Z", end: "2026-10-31T23:40:00.000Z",
      rrule: "FREQ=DAILY;UNTIL=20261130T155959Z",
    })]);
    const result = validatePlan(candidate);
    expect(result.valid).toBe(true);
    expect(result.counts.occurrences).toBe(30);
    expect(result.counts.byDay["2026-11-01"]).toBe(1);
    expect(result.counts.byDay["2026-11-30"]).toBe(1);
    expect(result.counts.byMonth["2026-11"]).toBe(30);
    expect(result.counts.byYear["2026"]).toBe(30);
  });

  it("rejects the old annual-review duplication even when the UIDs differ", () => {
    const result = validatePlan(plan([
      event({ uid: "annual-review@tangyou.example", title: "年度生活计划回顾" }),
      event({ uid: "special-47@tangyou.example", title: "年度生活计划回顾" }),
    ]));
    expect(result.valid).toBe(false);
    expect(result.semanticDuplicateCount).toBe(1);
    expect(result.conflictCount).toBe(1);
  });

  it("expands weekly and monthly series before checking the known three-way collision", () => {
    const candidate = plan([
      event({ uid: "weekly@tangyou.example", title: "采购清单", start: "2027-08-07T02:00:00Z", end: "2027-08-07T02:30:00Z", rrule: "FREQ=WEEKLY;BYDAY=SA;UNTIL=20270831T155959Z" }),
      event({ uid: "monthly@tangyou.example", title: "本月记录", start: "2027-08-28T02:00:00Z", end: "2027-08-28T02:30:00Z", rrule: "FREQ=MONTHLY;BYMONTHDAY=28;UNTIL=20270831T155959Z" }),
      event({ uid: "review@tangyou.example", title: "八月回顾", start: "2027-08-28T02:00:00Z", end: "2027-08-28T02:30:00Z" }),
    ]);
    candidate.period = { startDate: "2027-08-01", endDate: "2027-08-31", kind: "month" };
    const result = validatePlan(candidate);
    expect(result.valid).toBe(false);
    expect(result.conflictCount).toBe(3);
    expect(result.counts.occurrences).toBe(6);
  });

  it("detects duplicate UIDs and prevents export", () => {
    const candidate = plan([event(), event({ start: "2026-11-02T02:00:00Z", end: "2026-11-02T02:30:00Z" })]);
    expect(codes(candidate)).toContain("DUPLICATE_UID");
    expect(() => buildIcs(candidate)).toThrow();
  });

  it.each([
    ["2026-02-30T02:00:00Z", "2026-03-01T02:30:00Z"],
    ["2026-11-01T02:00", "2026-11-01T02:30"],
    ["2026-11-01T02:00:00", "2026-11-01T02:30:00"],
    ["2026-11-01T25:00:00Z", "2026-11-02T02:30:00Z"],
    ["2026-11-01T02:00:00.001Z", "2026-11-01T02:30:00Z"],
  ])("rejects invalid or ambiguous date/time %s", (start, end) => {
    expect(codes(plan([event({ start, end })]))).toContain("DATE_TIME");
  });

  it.each([
    "FREQ=DAILY",
    "FREQ=DAILY;COUNT=2;UNTIL=20261130T155959Z",
    "FREQ=DAILY;UNTIL=20261131T155959Z",
    "FREQ=DAILY;UNTIL=20261130T1559Z",
    "FREQ=HOURLY;COUNT=3",
    "FREQ=DAILY;COUNT=35",
    "FREQ=DAILY;COUNT=3;COUNT=2",
    "FREQ=DAILY;COUNT=3;BYHOUR=10",
  ])("fails closed for unbounded, invalid or unsupported recurrence %s", rrule => {
    expect(codes(plan([event({ rrule })]))).toContain("RECURRENCE");
  });

  it("rejects a recurrence whose DTSTART does not match its weekday filter", () => {
    expect(codes(plan([event({ rrule: "FREQ=WEEKLY;BYDAY=MO;COUNT=2" })]))).toContain("RECURRENCE");
  });

  it("checks full durations at the end of the plan, not only starts", () => {
    const candidate = plan([event({ start: "2026-11-30T15:50:00Z", end: "2026-11-30T16:10:00Z" })]);
    expect(codes(candidate)).toContain("OUTSIDE_PERIOD");
  });

  it("detects overnight intersection with a DATE all-day event and preserves exclusive end", () => {
    const candidate = plan([
      event({ uid: "overnight@tangyou.example", start: "2026-11-01T15:30:00Z", end: "2026-11-01T16:30:00Z" }),
      event({ uid: "allday@tangyou.example", title: "家庭出行", allDay: true, start: "2026-11-02", end: "2026-11-03" }),
    ]);
    const result = validatePlan(candidate);
    expect(result.conflictCount).toBe(1);
    expect(result.counts.byDay["2026-11-01"]).toBe(1);
    expect(result.counts.byDay["2026-11-02"]).toBe(2);
    expect(result.counts.byDay["2026-11-03"]).toBe(0);
  });

  it("allows consecutive appointments that touch at an endpoint", () => {
    const result = validatePlan(plan([
      event(),
      event({ uid: "next-event@tangyou.example", start: "2026-11-01T02:30:00Z", end: "2026-11-01T03:00:00Z" }),
    ]));
    expect(result.valid).toBe(true);
    expect(result.conflictCount).toBe(0);
  });

  it("requires confirmed inputs and rejects unknown scheduling fields", () => {
    expect(codes(plan([event({ confirmation: "pending" })]))).toContain("UNCONFIRMED");
    expect(codes(plan([event({ reviewRequired: true })]))).toContain("UNCONFIRMED");
    const candidate = plan();
    Object.assign(candidate.events[0]!, { exdates: ["2026-11-01T02:00:00Z"] });
    expect(codes(candidate)).toContain("UNKNOWN_EVENT_FIELD");
  });

  it("rejects invalid zones and nonexistent period dates", () => {
    const candidate = plan();
    candidate.timezone = "Mars/Olympus";
    expect(codes(candidate)).toContain("TIMEZONE");
    candidate.timezone = "Asia/Shanghai";
    candidate.period.endDate = "2026-11-31";
    expect(codes(candidate)).toContain("PERIOD");
  });

  it("exports stable, byte-folded ICS and round-trips with the application's parser", () => {
    const title = "家庭讨论：" + "今年的生活记录".repeat(12);
    const description = "第一行，包含,分号;反斜线\\\n第二行";
    const candidate = plan([event({ title, description })]);
    const first = buildIcs(candidate);
    expect(first).toBe(buildIcs(structuredClone(candidate)));
    expect(first).toContain("DTSTAMP:20261129T102000Z\r\n");
    expect(first).toContain("DTSTART:20261101T020000Z\r\n");
    expect(first).not.toContain("VALARM");
    expect(first).not.toContain("TZID");
    expect(first).not.toMatch(/(?<!\r)\n/);
    expect(first.split("\r\n").every(line => Buffer.byteLength(line, "utf8") <= 75)).toBe(true);
    const parsed = parseEvents(first);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]!.uid).toBe(candidate.events[0]!.uid);
    expect(parsed[0]!.summary).toBe(title);
    expect(parsed[0]!.description).toBe(description);
    expect(parsed[0]!.startsAt.toISOString()).toBe(candidate.events[0]!.start);
    expect(parsed[0]!.endsAt.toISOString()).toBe(candidate.events[0]!.end);
  });

  it("exports DATE all-day boundaries without converting them to UTC timestamps", () => {
    const candidate = plan([event({ allDay: true, start: "2026-11-02", end: "2026-11-04" })]);
    const ics = buildIcs(candidate);
    expect(ics).toContain("DTSTART;VALUE=DATE:20261102\r\nDTEND;VALUE=DATE:20261104\r\n");
    const parsed = parseEvents(ics);
    expect(parsed[0]!.allDay).toBe(true);
    expect(parsed[0]!.startsAt.toISOString().slice(0, 10)).toBe("2026-11-02");
    expect(parsed[0]!.endsAt.toISOString().slice(0, 10)).toBe("2026-11-04");
  });

  it("keeps file validation distinct from database import claims", () => {
    const candidate = plan();
    const summary = buildSummary(candidate);
    expect(summary).toContain("日程定义：1 条");
    expect(summary).toContain("不代表已经导入数据库");
    const missing = structuredClone(candidate) as Partial<Plan>;
    delete missing.generatedAt;
    expect(() => buildIcs(missing)).toThrow(/generatedAt/);
  });
});
