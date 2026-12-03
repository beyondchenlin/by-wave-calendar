// Date-only navigation and read-only event grouping for the Tangyou home page.
// Keep these rules independent of the calendar widget and of browser storage.
(function (root) {
  "use strict";

  function validDate(value) {
    return value != null && typeof value.getTime === "function" && Number.isFinite(value.getTime());
  }

  function dateKey(date) {
    if (!validDate(date)) return "";
    var year = date.getFullYear();
    if (year < 1 || year > 9999) return "";
    return String(year).padStart(4, "0") + "-" + String(date.getMonth() + 1).padStart(2, "0") + "-" + String(date.getDate()).padStart(2, "0");
  }

  function parseDateKey(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    var parts = value.split("-").map(Number);
    if (parts[0] < 1 || parts[1] < 1 || parts[1] > 12 || parts[2] < 1 || parts[2] > 31) return null;
    // setFullYear avoids the Date constructor's special 1900 offset for 0–99.
    // Local noon also avoids a midnight transition when navigating civil days.
    var date = new Date(0);
    date.setHours(12, 0, 0, 0);
    date.setFullYear(parts[0], parts[1] - 1, parts[2]);
    return dateKey(date) === value ? date : null;
  }

  function addDays(date, amount) {
    if (!validDate(date) || !Number.isSafeInteger(amount)) return null;
    var next = new Date(date.getTime());
    next.setHours(12, 0, 0, 0);
    next.setDate(next.getDate() + amount);
    return dateKey(next) ? next : null;
  }

  function weekStart(date) {
    return validDate(date) ? addDays(date, -((date.getDay() + 6) % 7)) : null;
  }

  function instant(value) {
    if (validDate(value)) return value.getTime();
    if (typeof value !== "string" || !value.trim()) return NaN;
    return Date.parse(value);
  }

  function bounds(event) {
    if (!event || typeof event !== "object" || event.deletedAt) return null;
    var start = instant(event.startsAt);
    var end = instant(event.endsAt);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
    if (event.allDay) {
      // The server deliberately supports both stored all-day conventions:
      // web/app = 23:59:59.999Z inclusive; imported ICS = next 00:00Z exclusive.
      // Match src/lib/ical.ts formatAllDayEnd: (end - 1ms) is the last UTC day,
      // with a minimum of the start day for historical zero-length rows.
      var first = new Date(start).toISOString().slice(0, 10);
      var last = new Date(Math.max(start, end - 1)).toISOString().slice(0, 10);
      if (!parseDateKey(first) || !parseDateKey(last)) return null;
      return { start: start, end: end, allDay: true, first: first, last: last };
    }
    var firstLocal = dateKey(new Date(start));
    if (!firstLocal) return null;
    return { start: start, end: end, allDay: false, first: firstLocal, last: "" };
  }

  function dayWindow(date) {
    var key = dateKey(date);
    if (!key) return null;
    var start = new Date(date.getTime());
    start.setHours(0, 0, 0, 0);
    var end = new Date(start.getTime());
    end.setDate(end.getDate() + 1);
    return { key: key, start: start.getTime(), end: end.getTime() };
  }

  function overlapsDay(span, day) {
    if (span.allDay) return span.first <= day.key && span.last >= day.key;
    // A timed event ending at today's midnight belongs to the previous day.
    // An actual zero-duration event at midnight belongs to this day.
    return span.start < day.end && (span.end > day.start || (span.start === span.end && span.start >= day.start));
  }

  function occurrenceKey(event, span) {
    // Recurring occurrences share their master id. Include the occurrence's
    // start and calendar so deduplication never erases another occurrence.
    return typeof event.id === "string" && event.id
      ? JSON.stringify([event.calendarId || "", event.id, span.start])
      : null;
  }

  function compareRows(a, b) {
    if (a.span.first !== b.span.first) return a.span.first < b.span.first ? -1 : 1;
    if (a.span.allDay !== b.span.allDay) return a.span.allDay ? -1 : 1;
    if (a.span.start !== b.span.start) return a.span.start - b.span.start;
    var left = String(a.event.summary || a.event.id || "");
    var right = String(b.event.summary || b.event.id || "");
    return left < right ? -1 : left > right ? 1 : 0;
  }

  function selectEvents(events, days) {
    if (!Array.isArray(events) || !days.length) return [];
    var seen = new Set();
    var selected = [];
    events.forEach(function (event) {
      var span = bounds(event);
      if (!span || !days.some(function (day) { return overlapsDay(span, day); })) return;
      var key = occurrenceKey(event, span);
      if (key !== null && seen.has(key)) return;
      if (key !== null) seen.add(key);
      selected.push({ event: event, span: span });
    });
    selected.sort(compareRows);
    return selected.map(function (row) { return row.event; });
  }

  function eventsForDay(events, date) {
    var day = dayWindow(date);
    return selectEvents(events, day ? [day] : []);
  }

  // `start` is the first civil day of the requested seven-day window.
  // The home page passes weekStart(selectedDate), so its week is Mon–Sun.
  function eventsForWeek(events, start) {
    var days = [];
    for (var i = 0; i < 7; i++) {
      var date = addDays(start, i);
      var day = date && dayWindow(date);
      if (day) days.push(day);
    }
    return selectEvents(events, days);
  }

  // Status and countdowns use civil-day boundaries for all-day entries, just
  // like grouping above. Their UTC storage dates are not local clock instants.
  function eventWindow(event) {
    var span = bounds(event);
    if (!span) return null;
    if (!span.allDay) return { start: span.start, end: span.end, first: span.first };
    var firstDay = dayWindow(parseDateKey(span.first));
    var lastDay = dayWindow(parseDateKey(span.last));
    if (!firstDay || !lastDay) return null;
    return { start: firstDay.start, end: lastDay.end, first: span.first };
  }

  const PASTEL_TONES = [
    { light: "#c4d7ff", lightPast: "#edf2ff", dark: "#283759", darkPast: "#1f283d", dot: "#5b86f7" }, // 柔蓝
    { light: "#beeee8", lightPast: "#ebfaf8", dark: "#1f3e3d", darkPast: "#1a2b2e", dot: "#2ec4b6" }, // 薄荷青
    { light: "#d0efc1", lightPast: "#eff9eb", dark: "#263e2a", darkPast: "#1d2c24", dot: "#65c466" }, // 嫩芽绿
    { light: "#b7e4ff", lightPast: "#ebf7ff", dark: "#1e3a52", darkPast: "#1a293a", dot: "#38bdf8" }, // 晴天蓝
    { light: "#fcccd7", lightPast: "#fdeff3", dark: "#47293a", darkPast: "#2f222c", dot: "#f4729b" }, // 樱花粉
    { light: "#e6d9fc", lightPast: "#f5f0fe", dark: "#362b54", darkPast: "#26223b", dot: "#9d7af7" }, // 淡熏紫
  ];
  const CATEGORY_TONE_IDX = { work: 0, meeting: 0, travel: 3, family: 2, health: 4, personal: 5 };
  function eventToneIndex(e) {
    const cat = e && (e.category || (e.extra && e.extra.category));
    if (cat && Object.prototype.hasOwnProperty.call(CATEGORY_TONE_IDX, cat)) return CATEGORY_TONE_IDX[cat];
    const key = String((e && (e.summary || e.title || e.id)) || "");
    let h = 3;
    for (let i = 0; i < key.length; i++) h = (Math.imul(h, 33) + key.charCodeAt(i)) >>> 0;
    return h % PASTEL_TONES.length;
  }
  function tonePastelStyle(toneIdx, isPast) {
    const tone = PASTEL_TONES[toneIdx % PASTEL_TONES.length];
    if (document.documentElement.getAttribute("data-mode") === "dark") {
      const bg = isPast ? tone.darkPast : tone.dark;
      return { backgroundColor: bg, borderColor: bg, dragBackgroundColor: tone.dark, color: isPast ? "#94a3b8" : "#f1f5f9" };
    }
    const bg = isPast ? tone.lightPast : tone.light;
    return { backgroundColor: bg, borderColor: bg, dragBackgroundColor: tone.light, color: isPast ? "#9ba1ae" : "#262a33" };
  }
  // Only materialize the currently visible window from the published sample.
  function demoEventsInRange(data, from, to) {
    const events = [];
    for (const item of data.series) {
      for (const start of item.starts) {
        if (start >= +to || start + item.duration <= +from) continue;
        events.push({ id: item.id + "~" + start, calendarId: data.calendars[0].id,
          summary: item.summary, description: item.description, rrule: item.rrule, allDay: item.allDay,
          startsAt: new Date(start).toISOString(), endsAt: new Date(start + item.duration).toISOString() });
      }
    }
    return events.sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  }

  root.BWC_TANGYOU_DATES = Object.freeze({
    PASTEL_TONES, eventToneIndex, tonePastelStyle, demoEventsInRange,
    parseDateKey: parseDateKey,
    dateKey: dateKey,
    addDays: addDays,
    weekStart: weekStart,
    eventsForDay: eventsForDay,
    eventsForWeek: eventsForWeek,
    eventWindow: eventWindow,
  });
})(typeof window !== "undefined" ? window : globalThis);
