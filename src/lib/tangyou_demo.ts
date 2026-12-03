import plan from "../../skills/tangyou-skill/examples/wang-shushu-2027/plan.json" with { type: "json" };
import { expandEvent } from "./rrule_expand.js";

const calendar = { id: "demo-calendar", name: plan.planName, color: "#4772fa", timezone: plan.timezone };

// Only the published fictional plan is used. Never read an account's calendars.
function prepareDemo() {
  const start = Date.parse(plan.period.startDate + "T00:00:00+08:00");
  const end = Date.parse(plan.period.endDate + "T00:00:00+08:00") + 86_400_000;
  const events: { id: string; summary: string; day: string; startsAt: string }[] = [];
  const series = plan.events.map(item => {
    const master = { id: item.uid, startsAt: new Date(item.start), endsAt: new Date(item.end),
      rrule: item.rrule, allDay: item.allDay, timeZone: plan.timezone };
    const starts: number[] = [];
    // The recurrence engine caps each request at 366 occurrences. Each half-open
    // window below is shorter and assigns any boundary occurrence exactly once.
    for (let from = start; from < end;) {
      const to = Math.min(from + 180 * 86_400_000, end);
      for (const occurrence of expandEvent(master, new Date(from), new Date(to))) {
        const time = occurrence.startsAt.getTime();
        if (time < from || time >= to) continue;
        starts.push(time);
        events.push({ id: item.uid + "~" + time, summary: item.title, startsAt: occurrence.startsAt.toISOString(),
          day: new Date(time + 8 * 3_600_000).toISOString().slice(0, 10) });
      }
      from = to;
    }
    return { id: item.uid, summary: item.title, description: item.description, allDay: item.allDay,
      rrule: item.rrule, duration: +master.endsAt - +master.startsAt, starts };
  });
  events.sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  // Transmit the notes and title once per series, even for daily activities.
  return { data: { calendars: [calendar], series }, events };
}

let published: ReturnType<typeof prepareDemo> | undefined;
export function tangyouDemo() {
  return published ??= prepareDemo();
}
