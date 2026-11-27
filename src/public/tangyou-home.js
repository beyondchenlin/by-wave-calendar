(function () {
  "use strict";
  var page = document.getElementById("tangyou-home");
  var dates = window.BWC_TANGYOU_DATES;
  if (!page || !dates) return;
  var strings = JSON.parse(document.getElementById("ty-home-strings").textContent);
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
  if (!start || !dates.addDays(start,-1) || !dates.addDays(start,8)) {
    selected = dates.parseDateKey(dates.dateKey(today)); start = dates.weekStart(selected); followsToday = true;
  }
  var events = [];
  var calendars = [];
  var loaded = false;
  var requestId = 0;
  var controller = null;
  var loading = false;
  var refreshPending = false;
  var refreshTimer = null;
  var $ = function (id) { return document.getElementById(id); };
  var formatter = new Intl.DateTimeFormat(locale, {month:"long",day:"numeric",weekday:"long"});
  var timeFormatter = new Intl.DateTimeFormat(locale, {hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
  function updateToday() {
    today = new Date();
    $("ty-today-date").textContent = new Intl.DateTimeFormat(locale, {year:"numeric",month:"long",day:"numeric",weekday:"long"}).format(today);
  }
  updateToday();

  function element(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function calendarUrl(day, create) {
    return "/app?date=" + encodeURIComponent(dates.dateKey(day)) + (create ? "&new=1" : "");
  }
  function status(title, description) {
    var host = $("ty-agenda-status");
    host.replaceChildren();
    if (title) host.append(element("strong", "", title));
    if (description) host.append(element("span", "", description));
    host.hidden = !title && !description;
  }
  function updateLinks() {
    $("ty-calendar-link").href = calendarUrl(selected, false);
    page.querySelectorAll("[data-ty-new]").forEach(function (link) {
      link.href = canCreate ? calendarUrl(selected, true) : "/app/calendars";
      if (!canCreate) link.textContent = t("createCalendar");
    });
  }
  function renderWeek(focusKey) {
    var focused = document.activeElement;
    if (!focusKey && focused && focused.parentElement === $("ty-week-days")) focusKey = focused.dataset.date;
    var end = dates.addDays(start, 6);
    var periodFormat = new Intl.DateTimeFormat(locale, {year:"numeric",month:"short",day:"numeric"});
    $("ty-week-period").textContent = periodFormat.format(start) + " – " + periodFormat.format(end);
    var fragment = document.createDocumentFragment();
    for (var i = 0; i < 7; i++) {
      var day = dates.addDays(start, i);
      var key = dates.dateKey(day);
      var button = element("button", "ty-date-button");
      button.type = "button";
      button.dataset.date = key;
      button.setAttribute("aria-label", formatter.format(day));
      button.setAttribute("aria-pressed", String(key === dates.dateKey(selected)));
      if (key === dates.dateKey(today)) button.setAttribute("aria-current", "date");
      button.dataset.hasEvents = String(loaded && dates.eventsForDay(events, day).length > 0);
      button.append(element("span", "ty-weekday", new Intl.DateTimeFormat(locale,{weekday:"narrow"}).format(day)));
      button.append(element("span", "ty-date-number", String(day.getDate())));
      var dot = element("span", "ty-date-dot"); dot.setAttribute("aria-hidden", "true"); button.append(dot);
      fragment.append(button);
    }
    $("ty-week-days").replaceChildren(fragment);
    if (focusKey) $("ty-week-days").querySelector('[data-date="' + focusKey + '"]')?.focus({preventScroll:true});
  }
  function renderDay() {
    $("ty-selected-date").textContent = formatter.format(selected);
    $("ty-event-list").replaceChildren();
    updateLinks();
    if (!loaded) return;
    var dayEvents = dates.eventsForDay(events, selected);
    $("ty-selected-total").textContent = String(dayEvents.length);
    $("ty-day-count").textContent = t("items", {count:dayEvents.length});
    $("ty-week-total").textContent = String(dates.eventsForWeek(events, start).length);
    if (!dayEvents.length) {
      status(t("emptyTitle"), calendars.length ? t("emptyDescription") : t("noCalendars"));
      if (!calendars.length) {
        var create = element("a", "ty-button ty-secondary", t("createCalendar"));
        create.href = "/app/calendars";
        $("ty-agenda-status").append(create);
      }
      return;
    }
    status("", "");
    var fragment = document.createDocumentFragment();
    dayEvents.forEach(function (event) {
      var item = element("li", "ty-event");
      var link = element("a", "ty-event-link");
      link.href = calendarUrl(selected, false);
      link.title = t("openInCalendar");
      var time = event.allDay ? t("allDay") : timeFormatter.format(new Date(event.startsAt));
      if (!event.allDay && dates.dateKey(new Date(event.startsAt)) !== dates.dateKey(selected)) time = t("continues");
      link.append(element("span", "ty-event-time", time));
      var copy = element("span", "ty-event-copy");
      copy.append(element("span", "ty-event-title", event.summary || t("untitled")));
      var calendar = calendars.find(function (c) {return c.id === event.calendarId;});
      if (calendar) copy.append(element("span", "ty-event-meta", calendar.name));
      if (event.location) copy.append(element("span", "ty-event-meta", event.location));
      link.append(copy);
      var arrow = element("span", "ty-event-arrow", "›"); arrow.setAttribute("aria-hidden", "true"); link.append(arrow);
      item.append(link); fragment.append(item);
    });
    $("ty-event-list").append(fragment);
  }
  async function loadWeek() {
    var id = ++requestId;
    loading = true;
    if (controller) controller.abort();
    controller = new AbortController();
    loaded = false;
    events = [];
    $("ty-retry").hidden = true;
    $("ty-event-list").replaceChildren();
    $("ty-selected-total").textContent = $("ty-week-total").textContent = $("ty-day-count").textContent = "—";
    page.setAttribute("aria-busy", "true");
    status("", t("loading"));
    renderWeek(); renderDay();
    var from = dates.addDays(start, -1); from.setHours(0,0,0,0);
    var to = dates.addDays(start, 8); to.setHours(0,0,0,0);
    var url = "/api/events?" + new URLSearchParams({from:from.toISOString(),to:to.toISOString()});
    var timer = window.setTimeout(function () { if (id === requestId) controller.abort(); }, 15000);
    try {
      var response = await fetch(url, {credentials:"same-origin",signal:controller.signal,cache:"no-store"});
      if (!response.ok) throw new Error("events unavailable");
      var data = await response.json();
      if (!Array.isArray(data.events) || !Array.isArray(data.calendars)) throw new Error("invalid events response");
      if (id !== requestId) return;
      events = data.events; calendars = data.calendars; loaded = true;
      renderWeek(); renderDay();
    } catch (_error) {
      if (id !== requestId) return;
      status("", t("loadError"));
      $("ty-retry").hidden = false;
    } finally {
      window.clearTimeout(timer);
      if (id === requestId) {
        loading = false;
        page.setAttribute("aria-busy", "false");
        if (refreshPending) scheduleRefresh();
      }
    }
  }
  function choose(day, keepFocus) {
    if (!day) return;
    var candidateStart = dates.weekStart(day);
    if (!candidateStart || !dates.addDays(candidateStart,-1) || !dates.addDays(candidateStart,8)) return;
    selected = day;
    followsToday = false;
    var newStart = candidateStart;
    if (dates.dateKey(newStart) !== dates.dateKey(start)) {start = newStart; void loadWeek();}
    else {renderWeek(keepFocus ? dates.dateKey(day) : null); renderDay();}
  }
  $("ty-week-days").addEventListener("click", function (event) {
    var button = event.target.closest("button[data-date]");
    if (!button) return;
    var date = dates.parseDateKey(button.dataset.date);
    if (date) choose(date, true);
  });
  $("ty-prev-week").addEventListener("click", function () {choose(dates.addDays(selected,-7),false);});
  $("ty-next-week").addEventListener("click", function () {choose(dates.addDays(selected,7),false);});
  $("ty-today").addEventListener("click", function () {updateToday(); choose(dates.parseDateKey(dates.dateKey(today)),false); followsToday = true;});
  $("ty-retry").addEventListener("click", function () {void loadWeek();});

  // Phone unlock / tab return does not necessarily reload the document.
  // Coalesce the browser signals, wait for any active request, and preserve
  // a deliberately chosen date. Only the default Today view follows midnight.
  function scheduleRefresh() {
    refreshPending = true;
    if (refreshTimer !== null || loading || document.hidden) return;
    refreshTimer = window.setTimeout(function () {
      refreshTimer = null;
      if (loading || document.hidden) return;
      refreshPending = false;
      updateToday();
      if (followsToday) {
        selected = dates.parseDateKey(dates.dateKey(today));
        start = dates.weekStart(selected);
      }
      void loadWeek();
    }, 50);
  }
  window.addEventListener("pageshow", function (event) {if (event.persisted) scheduleRefresh();});
  window.addEventListener("focus", scheduleRefresh);
  window.addEventListener("online", scheduleRefresh);
  document.addEventListener("visibilitychange", function () {if (!document.hidden) scheduleRefresh();});
  if (navigator.serviceWorker) {
    navigator.serviceWorker.addEventListener("message", function (event) {
      if (event.data && event.data.type === "bwc-events-sync") scheduleRefresh();
    });
  }
  void loadWeek();
})();
