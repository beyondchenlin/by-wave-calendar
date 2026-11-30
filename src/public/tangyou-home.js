(function () {
  "use strict";
  var page = document.getElementById("tangyou-home");
  var dates = window.BWC_TANGYOU_DATES;
  if (!page || !dates) return;
  var $ = function (id) { return document.getElementById(id); };
  var strings = JSON.parse($("ty-home-strings").textContent);
  var ownedIds = new Set(JSON.parse($("ty-owned-calendar-ids")?.textContent || "[]"));
  function t(key, values) {
    var text = strings["ty." + key] || key;
    Object.keys(values || {}).forEach(function (name) { text = text.replaceAll("{" + name + "}", String(values[name])); });
    return text;
  }
  var locale = page.dataset.locale || "zh-CN";
  var canCreate = page.dataset.canCreate === "true";
  var today = new Date();
  var entryDate = dates.parseDateKey(new URLSearchParams(window.location.search).get("date"));
  var followsToday = !entryDate;
  var selected = entryDate || dates.parseDateKey(dates.dateKey(today));
  var start = dates.weekStart(selected);
  if (!navigable(selected)) {
    selected = dates.parseDateKey(dates.dateKey(today)); start = dates.weekStart(selected); followsToday = true;
  }
  var month = firstOfMonth(selected);
  var events = [];
  var calendars = [];
  var loaded = false;
  var weekError = false;
  var requestId = 0;
  var controller = null;
  var loading = false;
  var nextEvents = [];
  var nextCalendars = [];
  var nextLoaded = false;
  var nextError = false;
  var nextRequestId = 0;
  var nextController = null;
  var nextLoading = false;
  var nextFrom = null;
  var nextTo = null;
  var nextDay = null;
  var monthEvents = [];
  var monthLoaded = false;
  var monthController = null;
  var monthRequestId = 0;
  var monthRequestKey = null;
  var monthLoading = false;
  var monthRefreshPending = false;
  var monthFrom = null;
  var monthTo = null;
  var refreshPending = false;
  var refreshTimer = null;
  var composing = false;
  var disposed = false;
  var pendingEventFocus = null;
  var formatter = new Intl.DateTimeFormat(locale, {month:"long",day:"numeric",weekday:"short"});
  var dayFormatter = new Intl.DateTimeFormat(locale, {month:"long",day:"numeric"});
  var weekdayFormatter = new Intl.DateTimeFormat(locale, {weekday:"short"});
  var narrowWeekdayFormatter = new Intl.DateTimeFormat(locale, {weekday:"narrow"});
  var timeFormatter = new Intl.DateTimeFormat(locale, {hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
  var monthFormatter = new Intl.DateTimeFormat(locale, {year:"numeric",month:"long"});

  function navigable(day) {
    var first = dates.weekStart(day);
    return !!(first && dates.addDays(first, -1) && dates.addDays(first, 8));
  }
  function firstOfMonth(day) {
    return dates.parseDateKey(dates.dateKey(day).slice(0, 8) + "01");
  }
  function element(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function calendarUrl(day, create) {
    return "/app?date=" + encodeURIComponent(dates.dateKey(day)) + (create ? "&new=1" : "");
  }
  function eventUrl(event, day) {
    var url = calendarUrl(day, false);
    // The read API includes shared calendars. Only server-supplied ownership
    // authorizes an edit entry point; all actual writes stay in the calendar.
    if (!ownedIds.has(event.calendarId) || typeof event.id !== "string" || !event.id) return url;
    return url + "&event=" + encodeURIComponent(event.id) + "&cal=" + encodeURIComponent(event.calendarId)
      + "&occurrenceStart=" + encodeURIComponent(new Date(event.startsAt).toISOString()) + "&occurrenceEnd=" + encodeURIComponent(new Date(event.endsAt).toISOString());
  }
  function eventState(event) {
    var span = dates.eventWindow(event);
    if (!span) return "";
    var now = today.getTime();
    if (span.end < now || (span.end === now && span.start !== span.end)) return "ended";
    return span.start <= now ? "ongoing" : "future";
  }
  function eventTime(event, day) {
    if (event.allDay) return t("allDay");
    return dates.dateKey(new Date(event.startsAt)) < dates.dateKey(day) ? t("continues") : timeFormatter.format(new Date(event.startsAt));
  }
  function relation(day) {
    var key = dates.dateKey(day);
    if (key === dates.dateKey(today)) return t("today");
    if (key === dates.dateKey(dates.addDays(today, 1))) return t("tomorrow");
    if (key === dates.dateKey(dates.addDays(today, -1))) return t("yesterday");
    return weekdayFormatter.format(day);
  }
  function dateLabel(day, count) {
    var key = dates.dateKey(day) === dates.dateKey(today) ? "todayDateAriaLabel" : "dateAriaLabel";
    return t(key, {date:formatter.format(day),count:count});
  }
  function status(title, description) {
    var host = $("ty-agenda-status");
    host.replaceChildren();
    if (title) host.append(element("strong", "", title));
    if (description) host.append(element("span", "", description));
    host.hidden = !title && !description;
  }
  function busy() { page.setAttribute("aria-busy", String(loading || nextLoading)); }

  // Dynamic areas are replaced together, while the search field and header
  // stay mounted. Restore date/event focus and local scroll without moving the
  // page to the focused button or disturbing the search selection/IME caret.
  function preserveView(render) {
    var active = document.activeElement;
    var host = active?.closest?.("#ty-week-days, #ty-month-days, #ty-event-list");
    var identity = host && {host:host.id,date:active.dataset.date,event:active.dataset.eventKey};
    var scrollNodes = [document.scrollingElement, document.documentElement, document.body, page.closest("main"), document.querySelector(".ty-week-scroll")].filter(Boolean);
    var positions = scrollNodes.map(function (node) { return {node:node,x:node.scrollLeft,y:node.scrollTop}; });
    render();
    if (identity && !active.isConnected) {
      var replacement = Array.from($(identity.host).querySelectorAll("[data-date], [data-event-key]")).find(function (node) {
        return identity.date ? node.dataset.date === identity.date : node.dataset.eventKey === identity.event;
      });
      if (replacement) replacement.focus({preventScroll:true});
    }
    positions.forEach(function (position) { position.node.scrollLeft = position.x; position.node.scrollTop = position.y; });
  }
  function updateLinks() {
    $("ty-calendar-link").href = calendarUrl(selected, false);
    page.querySelectorAll("[data-ty-new]").forEach(function (link) {
      var isFab = link.id === "ty-new-fab";
      var isDayAction = link.id === "ty-day-new";
      link.href = canCreate ? calendarUrl(selected, true) : "/app/calendars";
      link.setAttribute("aria-label", canCreate ? t("addToDay") + " · " + formatter.format(selected) : t("createCalendar"));
      if (!canCreate && (isFab || isDayAction)) {
        link.hidden = true;
        return;
      }
      if (!canCreate) {
        var label = link.querySelector("[data-ty-new-label]");
        if (label) label.textContent = t("createCalendar");
      }
    });
    if (canCreate) {
      $("ty-new-fab").hidden = false;
      $("ty-day-new").hidden = false;
    }
    $("ty-today").hidden = dates.dateKey(selected) === dates.dateKey(today);
  }
  var CATEGORY_TONE = { work: "0", meeting: "0", travel: "3", family: "2", health: "4", personal: "5" };
  function useAutoPastelTones() {
    var colors = new Set();
    calendars.forEach(function (c) {
      if (c && typeof c.color === "string" && c.color.trim()) colors.add(c.color.trim().toLowerCase());
    });
    return colors.size <= 1;
  }
  function eventTone(event) {
    var cat = event && (event.category || (event.extra && event.extra.category));
    if (cat && CATEGORY_TONE[cat]) return CATEGORY_TONE[cat];
    var key = String((event && (event.summary || event.id)) || "");
    var h = 17;
    for (var i = 0; i < key.length; i++) h = ((h * 33) ^ key.charCodeAt(i)) >>> 0;
    return String(h % 6);
  }
  function renderWeek() {
    var end = dates.addDays(start, 6);
    var periodFormat = new Intl.DateTimeFormat(locale, {month:"numeric",day:"numeric"});
    $("ty-week-period").textContent = periodFormat.format(start) + " – " + periodFormat.format(end);
    var fragment = document.createDocumentFragment();
    var emptyWeek = loaded && dates.eventsForWeek(events, start).length === 0;
    var autoTones = useAutoPastelTones();
    var previewLimit = parseInt(window.getComputedStyle(page).getPropertyValue("--ty-board-limit"), 10);
    if (!Number.isFinite(previewLimit)) previewLimit = 4;
    previewLimit = Math.min(4, Math.max(1, previewLimit));
    $("ty-week-days").classList.toggle("is-empty-week", emptyWeek);
    for (var i = 0; i < 7; i++) {
      var day = dates.addDays(start, i);
      var key = dates.dateKey(day);
      var dayEvents = loaded ? dates.eventsForDay(events, day) : [];
      var button = element("button", "ty-date-button" + (loaded && dayEvents.length === 0 ? " is-empty-day" : ""));
      button.type = "button";
      button.dataset.date = key;
      button.setAttribute("aria-label", dateLabel(day, loaded ? t("items", {count:dayEvents.length}) : "—"));
      button.setAttribute("aria-pressed", String(key === dates.dateKey(selected)));
      if (key === dates.dateKey(today)) button.setAttribute("aria-current", "date");
      button.dataset.hasEvents = String(loaded && dayEvents.length > 0);
      var weekdayLabel = element("span", "ty-weekday");
      weekdayLabel.append(element("span", "ty-weekday-full", key === dates.dateKey(today) ? t("today") : weekdayFormatter.format(day)));
      weekdayLabel.append(element("span", "ty-weekday-narrow", key === dates.dateKey(today) ? t("today") : narrowWeekdayFormatter.format(day)));
      weekdayLabel.setAttribute("aria-hidden", "true");
      button.append(weekdayLabel);
      button.append(element("span", "ty-date-number", String(day.getDate())));
      button.append(element("span", "ty-day-count", loaded ? (dayEvents.length ? t("items", {count:dayEvents.length}) : "") : "—"));
      var board = element("span", "ty-board-events");
      board.setAttribute("aria-hidden", "true");
      if (!loaded) board.append(element("span", "ty-board-empty", t(weekError ? "loadError" : "loading")));
      dayEvents.slice(0, previewLimit).forEach(function (event) {
        var state = eventState(event);
        var chip = element("span", "ty-board-event" + (state === "ended" ? " is-ended" : ""));
        var calendar = calendars.find(function (c) {return c.id === event.calendarId;});
        if (calendar && /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(calendar.color || "")) chip.style.setProperty("--ty-event-color", calendar.color);
        if (autoTones || (event.category || (event.extra && event.extra.category))) chip.dataset.tone = eventTone(event);
        chip.append(element("span", "ty-board-event-time", eventTime(event, day)));
        var title = element("span", "ty-board-event-title", event.summary || t("untitled"));
        title.title = event.summary || t("untitled");
        chip.append(title); board.append(chip);
      });
      if (dayEvents.length > previewLimit) board.append(element("span", "ty-board-more", t("moreItems", {count:dayEvents.length - previewLimit})));
      button.append(board); fragment.append(button);
    }
    $("ty-week-days").replaceChildren(fragment);
  }
  function renderMonth() {
    if (!$("ty-month-days")) return;
    $("ty-month-label").textContent = monthFormatter.format(month);
    var fragment = document.createDocumentFragment();
    var first = dates.weekStart(month);
    var offset = Math.round((month.getTime() - first.getTime()) / 86400000);
    var daysInMonth = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
    var rows = Math.ceil((offset + daysInMonth) / 7);
    $("ty-month-days").style.setProperty("--ty-month-rows", String(rows));
    var narrowWeekday = new Intl.DateTimeFormat(locale, {weekday:"narrow"});
    for (var weekday = 0; weekday < 7; weekday++) {
      var label = element("span", "ty-month-weekday", narrowWeekday.format(dates.addDays(first, weekday)));
      label.setAttribute("aria-hidden", "true"); fragment.append(label);
    }
    for (var i = 0; i < rows * 7; i++) {
      var day = dates.addDays(first, i);
      if (!day) continue;
      var key = dates.dateKey(day);
      var inWeek = key >= dates.dateKey(start) && key <= dates.dateKey(dates.addDays(start, 6));
      var inMonthWindow = monthLoaded && monthFrom && monthTo && day >= monthFrom && day < monthTo;
      var known = inMonthWindow || (loaded && inWeek);
      var sourceEvents = inMonthWindow ? monthEvents : events;
      var count = known ? dates.eventsForDay(sourceEvents, day).length : null;
      var button = element("button", "ty-month-day" + (inWeek ? " is-current-week" : "") + (day.getMonth() !== month.getMonth() ? " is-outside-month" : ""), String(day.getDate()));
      button.type = "button";
      button.dataset.date = key;
      button.dataset.inWeek = String(inWeek);
      button.dataset.hasEvents = String(known && count > 0);
      button.dataset.loaded = String(known);
      button.setAttribute("aria-pressed", String(key === dates.dateKey(selected)));
      button.setAttribute("aria-label", dateLabel(day, known ? t("items", {count:count}) : "—"));
      if (key === dates.dateKey(today)) button.setAttribute("aria-current", "date");
      if (!navigable(day)) button.disabled = true;
      if (known && count) {
        var dot = element("span", "ty-month-dot"); dot.setAttribute("aria-hidden", "true"); button.append(dot);
      }
      fragment.append(button);
    }
    $("ty-month-days").replaceChildren(fragment);
  }
  function renderDay() {
    $("ty-selected-date").textContent = dayFormatter.format(selected) + " · " + relation(selected);
    $("ty-event-list").replaceChildren();
    $("ty-empty-add").hidden = true;
    updateLinks();
    if (!loaded) {
      $("ty-selected-total").textContent = $("ty-week-total").textContent = $("ty-day-count").textContent = "—";
      status("", t(weekError ? "loadError" : "loading"));
      return;
    }
    var dayEvents = dates.eventsForDay(events, selected);
    $("ty-selected-total").textContent = String(dayEvents.length);
    $("ty-day-count").textContent = t("items", {count:dayEvents.length});
    $("ty-week-total").textContent = String(dates.eventsForWeek(events, start).length);
    if (!dayEvents.length) {
      status(t("emptyTitle"), canCreate ? t("emptyDescription") : t("noCalendars"));
      $("ty-empty-add").hidden = false;
      return;
    }
    status("", "");
    var autoTones = useAutoPastelTones();
    var fragment = document.createDocumentFragment();
    dayEvents.forEach(function (event) {
      var state = eventState(event);
      var item = element("li", "ty-event" + (state === "ended" ? " is-ended" : state === "ongoing" ? " is-ongoing" : ""));
      var link = element("a", "ty-event-link");
      link.href = eventUrl(event, selected);
      link.dataset.eventKey = JSON.stringify([event.calendarId, event.id, event.startsAt]);
      link.title = t(ownedIds.has(event.calendarId) ? "viewEdit" : "viewOnly");
      link.append(element("span", "ty-event-time", eventTime(event, selected)));
      var copy = element("span", "ty-event-copy");
      copy.append(element("span", "ty-event-title", event.summary || t("untitled")));
      var calendar = calendars.find(function (c) {return c.id === event.calendarId;});
      if (calendar && (calendars.length > 1 || !ownedIds.has(calendar.id))) copy.append(element("span", "ty-event-meta", calendar.name));
      if (calendar && /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(calendar.color || "")) link.style.setProperty("--ty-event-color", calendar.color);
      if (autoTones || (event.category || (event.extra && event.extra.category))) link.dataset.tone = eventTone(event);
      if (event.location) copy.append(element("span", "ty-event-meta", event.location));
      if (state === "ongoing") copy.append(element("span", "ty-event-state", t("inProgress")));
      if (!ownedIds.has(event.calendarId)) copy.append(element("span", "ty-event-meta ty-readonly", t("readOnlyCalendar")));
      link.append(copy);
      var arrow = element("span", "ty-event-arrow", "›"); arrow.setAttribute("aria-hidden", "true"); link.append(arrow);
      item.append(link); fragment.append(item);
    });
    $("ty-event-list").append(fragment);
  }
  function renderAgenda() {
    preserveView(function () {
      renderWeek(); renderMonth(); renderDay();
      if (loaded || weekError) $("ty-event-list").style.minHeight = "";
    });
    if (loaded && pendingEventFocus) {
      var saved = pendingEventFocus; pendingEventFocus = null;
      if (saved.date === dates.dateKey(selected) && (!document.activeElement || document.activeElement === document.body)) {
        var link = Array.from($("ty-event-list").querySelectorAll("[data-event-key]")).find(function (node) {return node.dataset.eventKey === saved.key;});
        if (link) link.focus({preventScroll:true});
      }
    }
  }

  function revealSelectedDesktopDay() {
    if (typeof window.matchMedia !== "function" || !window.matchMedia("(min-width:56em)").matches) return;
    var strip = document.querySelector(".ty-week-scroll");
    if (!strip || !strip.clientWidth || strip.scrollWidth <= strip.clientWidth + 2) return;
    var activeDay = $("ty-week-days").querySelector('[aria-pressed="true"]');
    if (!activeDay) return;
    var stripRect = strip.getBoundingClientRect(), dayRect = activeDay.getBoundingClientRect();
    if (dayRect.right > stripRect.right) strip.scrollLeft += dayRect.right - stripRect.right;
    else if (dayRect.left < stripRect.left) strip.scrollLeft -= stripRect.left - dayRect.left;
  }

  function updateToday() {
    today = new Date();
    var hour = today.getHours();
    var greeting = hour < 5 ? "greetingNight" : hour < 11 ? "greetingMorning" : hour < 13 ? "greetingNoon" : hour < 18 ? "greetingAfternoon" : "greetingEvening";
    $("ty-today-date").textContent = formatter.format(today) + " · " + t(greeting);
  }
  function countdown(event) {
    var span = dates.eventWindow(event);
    if (eventState(event) === "ongoing") return t("inProgress");
    var day = dates.parseDateKey(span.first);
    if (span.first === dates.dateKey(today)) {
      var minutes = Math.max(1, Math.ceil((span.start - today.getTime()) / 60000));
      var hours = Math.floor(minutes / 60);
      if (!hours) return t("startsInMinutes", {minutes:minutes});
      return t(minutes % 60 ? "startsInHoursMinutes" : "startsInHours", {hours:hours,minutes:minutes % 60});
    }
    if (span.first === dates.dateKey(dates.addDays(today, 1))) return t("tomorrow");
    if (span.first === dates.dateKey(dates.addDays(today, 2))) return t("dayAfterTomorrow");
    return formatter.format(day);
  }
  function renderNext() {
    updateToday();
    var dayEvents = nextLoaded ? dates.eventsForDay(nextEvents, today) : [];
    var remaining = dayEvents.filter(function (event) { return eventState(event) !== "ended"; });
    $("ty-home-heading").textContent = !nextLoaded ? t(nextError ? "loadError" : "loading")
      : !dayEvents.length ? t("todayEmpty") : remaining.length ? t("todayRemaining", {count:remaining.length}) : t("todayEnded");
    var candidates = nextLoaded ? nextEvents.filter(function (event) {
      var span = dates.eventWindow(event);
      return span && eventState(event) !== "ended" && span.start < nextTo.getTime();
    }) : [];
    candidates.sort(function (a, b) {
      var aOngoing = eventState(a) === "ongoing", bOngoing = eventState(b) === "ongoing";
      if (aOngoing !== bOngoing) return aOngoing ? -1 : 1;
      return dates.eventWindow(a).start - dates.eventWindow(b).start;
    });
    var event = candidates[0];
    var card = $("ty-next-card");
    card.classList.toggle("is-empty", !event);
    $("ty-next-content").hidden = !event;
    $("ty-next-countdown").hidden = !event;
    $("ty-next-status").hidden = !!event;
    $("ty-next-status").textContent = nextError ? t("nextLoadError") : nextLoaded ? t("nextEmptyRange") : t("loading");
    var nextLabel = $("ty-next-label");
    if (nextLabel) nextLabel.textContent = t(event ? "nextItem" : "upNext");
    $("ty-next-card").title = t("nextRangeNotice");
    $("ty-next-retry").hidden = !nextError;
    nextDay = null;
    if (!event) return;
    var span = dates.eventWindow(event);
    nextDay = eventState(event) === "ongoing" ? dates.parseDateKey(dates.dateKey(today)) : dates.parseDateKey(span.first);
    $("ty-next-countdown").textContent = countdown(event);
    $("ty-next-time").textContent = event.allDay ? t("allDay") : timeFormatter.format(new Date(event.startsAt));
    $("ty-next-title").textContent = event.summary || t("untitled");
    var calendar = nextCalendars.find(function (c) {return c.id === event.calendarId;});
    $("ty-next-note").textContent = event.location || (calendar && calendar.name) || "";
    $("ty-next-open").href = eventUrl(event, nextDay);
    $("ty-next-open").textContent = t(ownedIds.has(event.calendarId) ? "viewEdit" : "viewOnly");
    $("ty-next-day").hidden = dates.dateKey(nextDay) === dates.dateKey(selected);
  }

  // Both data windows share transport rules but own cancellation/generation.
  // The timeout rejects even if a browser/mock ignores AbortSignal, so a late
  // successful response can never resurrect a timed-out request.
  async function readWindow(from, to, signalController) {
    var timer;
    var abortListener;
    var cancelled = new Promise(function (_resolve, reject) {
      abortListener = function () { reject(new Error("events request cancelled")); };
      signalController.signal.addEventListener("abort", abortListener, {once:true});
      timer = window.setTimeout(function () { signalController.abort(); }, 15000);
    });
    var url = "/api/events?" + new URLSearchParams({from:from.toISOString(),to:to.toISOString()});
    try {
      return await Promise.race([cancelled, (async function () {
        var response = await fetch(url, {credentials:"same-origin",signal:signalController.signal,cache:"no-store"});
        if (!response.ok) throw new Error("events unavailable");
        var data = await response.json();
        if (!Array.isArray(data.events) || !Array.isArray(data.calendars)) throw new Error("invalid events response");
        return data;
      })()]);
    } finally {
      window.clearTimeout(timer);
      signalController.signal.removeEventListener("abort", abortListener);
    }
  }
  async function loadWeek() {
    var id = ++requestId;
    loading = true;
    if (controller) controller.abort();
    controller = new AbortController();
    var focusedEvent = document.activeElement?.closest?.("#ty-event-list [data-event-key]");
    if (focusedEvent) pendingEventFocus = {key:focusedEvent.dataset.eventKey,date:dates.dateKey(selected)};
    // Keep the old list footprint while its data is unavailable. Otherwise a
    // long page shrinks, the browser clamps scrollTop and cannot restore it.
    var listHeight = $("ty-event-list").getBoundingClientRect().height;
    if (listHeight) $("ty-event-list").style.minHeight = listHeight + "px";
    loaded = false; weekError = false; events = []; calendars = [];
    $("ty-retry").hidden = true;
    busy(); renderAgenda();
    var from = dates.addDays(start, -1); from.setHours(0,0,0,0);
    var to = dates.addDays(start, 8); to.setHours(0,0,0,0);
    try {
      var data = await readWindow(from, to, controller);
      if (id !== requestId || disposed) return;
      events = data.events; calendars = data.calendars; loaded = true;
      renderAgenda();
    } catch (_error) {
      if (id !== requestId || disposed) return;
      weekError = true; pendingEventFocus = null;
      $("ty-retry").hidden = false;
      renderAgenda();
    } finally {
      if (id === requestId && !disposed) {
        loading = false; busy();
        if (refreshPending) scheduleRefresh();
      }
    }
  }
  async function loadNext() {
    var id = ++nextRequestId;
    nextLoading = true;
    if (nextController) nextController.abort();
    nextController = new AbortController();
    nextLoaded = false; nextError = false; nextEvents = []; nextCalendars = [];
    nextFrom = dates.parseDateKey(dates.dateKey(new Date())); nextFrom.setHours(0,0,0,0);
    nextTo = dates.addDays(nextFrom, 14); nextTo.setHours(0,0,0,0);
    var from = new Date(nextFrom.getTime()), to = new Date(nextTo.getTime());
    busy(); preserveView(renderNext);
    try {
      var data = await readWindow(from, to, nextController);
      if (id !== nextRequestId || disposed) return;
      // Reuse the shared date model to validate and de-duplicate instances.
      var rows = dates.eventsForWeek(data.events, from).concat(dates.eventsForWeek(data.events, dates.addDays(from, 7)));
      var seen = new Set();
      nextEvents = rows.filter(function (event) {
        var key = JSON.stringify([event.calendarId, event.id, event.startsAt]);
        if (seen.has(key)) return false;
        seen.add(key); return true;
      });
      nextCalendars = data.calendars; nextLoaded = true;
      preserveView(renderNext);
    } catch (_error) {
      if (id !== nextRequestId || disposed) return;
      nextError = true; preserveView(renderNext);
    } finally {
      if (id === nextRequestId && !disposed) {
        nextLoading = false; busy();
        if (refreshPending) scheduleRefresh();
      }
    }
  }
  async function loadMonth(force) {
    if (disposed) return;
    var visible = typeof window.matchMedia === "function" && window.matchMedia("(min-width:56em)").matches;
    if (!visible) {
      ++monthRequestId;
      if (monthController) monthController.abort();
      monthController = null; monthRequestKey = null; monthLoading = false; monthRefreshPending = false;
      monthLoaded = false; monthEvents = []; monthFrom = monthTo = null;
      preserveView(renderMonth);
      return;
    }
    var key = dates.dateKey(month);
    // Width changes do not restart a read for the same displayed month.
    // Explicit refreshes and month navigation still obtain fresh server data.
    if (key === monthRequestKey && monthLoading) {
      if (force !== false) monthRefreshPending = true;
      return;
    }
    if (force === false && key === monthRequestKey && monthLoaded) return;
    monthRefreshPending = false;
    var id = ++monthRequestId;
    if (monthController) monthController.abort();
    var activeController = new AbortController();
    monthController = activeController; monthRequestKey = key; monthLoading = true;
    monthLoaded = false; monthEvents = [];
    var from = dates.addDays(firstOfMonth(month), -1);
    var nextMonth = new Date(month.getTime()); nextMonth.setMonth(nextMonth.getMonth() + 1);
    var to = dates.addDays(firstOfMonth(nextMonth), 1);
    if (!from || !to) {
      monthLoading = false; monthController = null; monthRequestKey = null;
      monthFrom = monthTo = null; preserveView(renderMonth); return;
    }
    from.setHours(0,0,0,0); to.setHours(0,0,0,0);
    monthFrom = from; monthTo = to;
    preserveView(renderMonth);
    try {
      var data = await readWindow(from, to, activeController);
      if (id !== monthRequestId || disposed) return;
      monthEvents = data.events; monthLoaded = true;
      preserveView(renderMonth);
    } catch (_error) {
      if (id !== monthRequestId || disposed) return;
      monthLoaded = false; monthEvents = [];
      preserveView(renderMonth);
    } finally {
      if (id === monthRequestId && !disposed) {
        monthLoading = false; monthController = null;
        if (monthRefreshPending) { monthRefreshPending = false; void loadMonth(); }
      }
    }
  }
  function choose(day, keepFocus, source) {
    if (!day || !navigable(day)) return;
    selected = day; followsToday = false; month = firstOfMonth(day); pendingEventFocus = null;
    void loadMonth(false);
    var newStart = dates.weekStart(day);
    if (dates.dateKey(newStart) !== dates.dateKey(start)) {start = newStart; void loadWeek();}
    else renderAgenda();
    preserveView(renderNext);
    if (keepFocus) {
      var host = source || $("ty-week-days");
      var button = Array.from(host.querySelectorAll("button[data-date]")).find(function (node) {return node.dataset.date === dates.dateKey(day);});
      if (button) button.focus({preventScroll:true});
    }
    revealSelectedDesktopDay();
  }
  function goToday() {
    updateToday(); choose(dates.parseDateKey(dates.dateKey(today)), false); followsToday = true;
    if (nextFrom && dates.dateKey(nextFrom) !== dates.dateKey(today)) void loadNext();
  }
  $("ty-week-days").addEventListener("click", function (event) {
    var button = event.target.closest("button[data-date]");
    if (button) choose(dates.parseDateKey(button.dataset.date), true);
  });
  $("ty-month-days")?.addEventListener("click", function (event) {
    var button = event.target.closest("button[data-date]");
    if (button) choose(dates.parseDateKey(button.dataset.date), true, $("ty-month-days"));
  });
  function moveMonth(amount) {
    var next = new Date(month.getTime()); next.setMonth(next.getMonth() + amount);
    if (!navigable(next)) return;
    month = next; preserveView(renderMonth); void loadMonth();
  }
  $("ty-prev-month")?.addEventListener("click", function () {moveMonth(-1);});
  $("ty-next-month")?.addEventListener("click", function () {moveMonth(1);});
  $("ty-prev-week").addEventListener("click", function () {choose(dates.addDays(selected,-7),false);});
  $("ty-next-week").addEventListener("click", function () {choose(dates.addDays(selected,7),false);});
  $("ty-today").addEventListener("click", goToday);
  $("ty-retry").addEventListener("click", function () {void loadWeek();});
  $("ty-next-retry").addEventListener("click", function () {void loadNext();});
  $("ty-next-day").addEventListener("click", function () {if (nextDay) choose(nextDay, true);});

  var swipe = null;
  var suppressClickUntil = 0;
  var strip = document.querySelector(".ty-week-scroll");
  strip.addEventListener("pointerdown", function (event) {
    if (event.button && event.button !== 0 || event.isPrimary === false) return;
    swipe = {x:event.clientX,y:event.clientY,id:event.pointerId};
  });
  strip.addEventListener("pointercancel", function () {swipe = null;});
  strip.addEventListener("pointerup", function (event) {
    if (!swipe || swipe.id !== event.pointerId) {swipe = null; return;}
    var movement = swipe; swipe = null;
    var dx = event.clientX - movement.x, dy = event.clientY - movement.y;
    if (Math.abs(dx) <= 50 || Math.abs(dx) <= Math.abs(dy) * 1.5) return;
    suppressClickUntil = Date.now() + 500;
    // Overflow is a desktop-only fallback. Preserve native panning there;
    // week arrows remain explicit and a horizontal drag never changes weeks.
    if (typeof window.matchMedia === "function" && window.matchMedia("(min-width:56em)").matches &&
        strip.scrollWidth > strip.clientWidth + 2) return;
    event.preventDefault();
    choose(dates.addDays(selected, dx < 0 ? 7 : -7), false);
  });
  strip.addEventListener("click", function (event) {
    if (Date.now() < suppressClickUntil) {event.preventDefault(); event.stopImmediatePropagation();}
  }, true);

  function isEditing(target) {
    return !!target?.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]');
  }
  function panelOpen() {
    if (document.documentElement.dataset.readingOpen === "true" || window.bwc?.dialogs?.top?.()) return true;
    return Array.from(document.querySelectorAll('dialog[open], [role="dialog"], [aria-modal="true"], [data-reading-popover], #bwc-palette')).some(function (node) {
      return !node.hidden && node.getAttribute("aria-hidden") !== "true" && !node.classList.contains("hidden") && window.getComputedStyle(node).display !== "none";
    });
  }
  ["pointerdown", "click", "keydown"].forEach(function (type) {
    document.addEventListener(type, function () {pendingEventFocus = null;}, true);
  });
  document.addEventListener("focusin", function (event) {
    if (event.target !== document.body) pendingEventFocus = null;
  });
  window.addEventListener("bwc:reading-change", function () {
    renderAgenda(); revealSelectedDesktopDay();
  });
  window.addEventListener("resize", function () {
    void loadMonth(false);
    preserveView(renderWeek);
  });
  document.addEventListener("compositionstart", function () {composing = true;});
  document.addEventListener("compositionend", function () {composing = false;});
  document.addEventListener("keydown", function (event) {
    if (event.defaultPrevented) return;
    if (event.isComposing || composing || event.ctrlKey || event.metaKey || event.altKey || panelOpen()) {
      // The shared palette also handles slash in capture phase. Suppress that
      // fallback on this page while its own shortcuts are intentionally idle.
      if (event.key === "/" && !isEditing(event.target)) event.preventDefault();
      return;
    }
    if (isEditing(event.target)) {
      if (event.key === "Escape" && event.target === $("ty-search-input")) {event.preventDefault(); event.target.value = "";}
      return;
    }
    var day = null;
    if (event.key === "ArrowLeft") day = dates.addDays(selected, -1);
    else if (event.key === "ArrowRight") day = dates.addDays(selected, 1);
    else if (event.key.toLowerCase() === "t") {event.preventDefault(); goToday(); return;}
    else if (event.key.toLowerCase() === "n") {
      event.preventDefault(); $("ty-top-new").click(); return;
    } else if (event.key === "/") {
      event.preventDefault(); $("ty-search-input")?.focus({preventScroll:true}); return;
    }
    if (!day) return;
    event.preventDefault();
    var host = document.activeElement?.closest?.("#ty-week-days, #ty-month-days");
    choose(day, !!host, host);
  }, true);

  // Resume signals are coalesced across BOTH requests. A signal never cancels
  // an in-flight read; it schedules one more pair after the active reads end.
  function scheduleRefresh() {
    if (disposed) return;
    refreshPending = true;
    if (refreshTimer !== null || loading || nextLoading || document.hidden) return;
    refreshTimer = window.setTimeout(function () {
      refreshTimer = null;
      if (loading || nextLoading || document.hidden || disposed) return;
      refreshPending = false;
      updateToday();
      if (followsToday) {
        selected = dates.parseDateKey(dates.dateKey(today)); start = dates.weekStart(selected); month = firstOfMonth(selected);
      }
      void loadWeek(); void loadNext(); void loadMonth();
    }, 50);
  }
  window.addEventListener("pageshow", function (event) {if (event.persisted) {disposed = false; scheduleRefresh();}});
  window.addEventListener("focus", scheduleRefresh);
  window.addEventListener("online", scheduleRefresh);
  document.addEventListener("visibilitychange", function () {if (!document.hidden) scheduleRefresh();});
  if (navigator.serviceWorker) {
    navigator.serviceWorker.addEventListener("message", function (event) {
      if (event.data && event.data.type === "bwc-events-sync") scheduleRefresh();
    });
  }
  window.setInterval(function () {
    if (disposed || document.hidden || composing || isEditing(document.activeElement) || panelOpen()) return;
    var previous = dates.dateKey(today);
    updateToday();
    if (previous !== dates.dateKey(today)) {scheduleRefresh(); return;}
    preserveView(function () {renderNext(); renderWeek(); renderMonth(); renderDay();});
  }, 30000);
  window.addEventListener("pagehide", function (event) {
    if (event.persisted) return;
    disposed = true; ++requestId; ++nextRequestId;
    if (controller) controller.abort();
    if (nextController) nextController.abort();
    if (monthController) monthController.abort();
    ++monthRequestId;
    if (refreshTimer !== null) window.clearTimeout(refreshTimer);
  });
  updateToday();
  void loadWeek(); void loadNext(); void loadMonth();
  revealSelectedDesktopDay();
})();