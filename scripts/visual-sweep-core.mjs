/** Pure case generation and DOM measurements, also reusable by the connected browser. */
const unique = values => [...new Set(values)].sort((a, b) => a - b);
export const mobileWidths = unique([...Array.from({ length: 36 }, (_, i) => 320 + i * 16), 895, 360, 375, 390, 414, 430]);
export const desktopWidths = unique([...Array.from({ length: 33 }, (_, i) => 896 + i * 32), 1024, 1199, 1200, 1366, 1439, 1440, 1536, 1680, 1919, 1920, 2048, 2560, 3440, 3840]);
export function cases({ smoke = false } = {}) {
  const rows = [];
  for (const account of ["visual-a@tangyou.local", "visual-b@tangyou.local"])
    for (const palette of ["emerald", "indigo"])
      for (const scale of smoke ? [100, 140] : [100, 115, 130, 140])
        for (const mode of ["light", "dark"])
          for (const width of smoke ? [320, 360, 800, 896, 1024, 1280, 1440, 2560] : [...mobileWidths, ...desktopWidths])
            for (const height of smoke ? [width < 896 ? 640 : 720] : width < 896 ? [640, 844] : [720, 768, 900, 1080])
              rows.push({ id: [account.slice(0, 8), palette, width, height, scale, mode].join("-"), account, palette, scale, mode, width, height });
  return rows;
}
// This function is serializable: both test runners operate the same actual scroll host.
export function scrollHome(position = "top") {
  const home = document.querySelector("#tangyou-home"), main = home?.closest("main");
  const inner = innerWidth < 896 && main && ["auto", "scroll"].includes(getComputedStyle(main).overflowY);
  const host = inner ? main : document.scrollingElement || document.documentElement;
  if (position === "top") {
    window.scrollTo(0, 0);
    if (main) main.scrollTop = 0;
    host.scrollTop = 0;
    const strip = document.querySelector(".ty-week-scroll"); if (strip) strip.scrollLeft = 0;
  } else if (inner) {
    window.scrollTo(0, 0); host.scrollTop = host.scrollHeight;
  } else window.scrollTo(0, host.scrollHeight);
  return { selector: inner ? "main" : "document", scrollTop: host.scrollTop, scrollHeight: host.scrollHeight, clientHeight: host.clientHeight };
}

export function inspectHome() {
  const stage = "top";

  const root = document.documentElement, home = document.querySelector("#tangyou-home"), header = document.querySelector(".ty-home-header");
  if (!home) return { failures: [{ rule: "page", detail: "首页根节点不存在" }] };
  const failures = [], styles = new Map(), boxes = new Map();
  const style = el => { if (!styles.has(el)) styles.set(el, getComputedStyle(el)); return styles.get(el); };
  const box = r => ({ x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom });
  const bounds = el => { if (!boxes.has(el)) boxes.set(el, box(el.getBoundingClientRect())); return boxes.get(el); };
  const name = el => el.id ? "#" + el.id : el.tagName.toLowerCase() + (typeof el.className === "string" && el.className.trim() ? "." + el.className.trim().split(/\s+/).slice(0, 2).join(".") : "");
  // Layout visibility remains separate from painting: intrinsic targets and fonts are still checked below the fold.
  const visible = el => {
    if (!el || !el.getClientRects().length || el.closest("[hidden],.sr-only,.ty-visually-hidden")) return false;
    const c = style(el), r = bounds(el);
    return c.display !== "none" && c.visibility !== "hidden" && c.clip !== "rect(0px, 0px, 0px, 0px)" && r.width > 1 && r.height > 1;
  };
  const clips = value => ["hidden", "clip", "auto", "scroll"].includes(value);
  const viewport = { x: 0, y: 0, right: innerWidth, bottom: innerHeight };
  const clientBox = el => { const r = bounds(el); return { x: r.x + el.clientLeft, y: r.y + el.clientTop, right: r.x + el.clientLeft + el.clientWidth, bottom: r.y + el.clientTop + el.clientHeight }; };
  function fixedContainer(el) {
    if (style(el).position !== "fixed") return undefined;
    for (let p = el.parentElement; p && p !== root; p = p.parentElement) {
      const c = style(p);
      if (c.transform !== "none" || c.perspective !== "none" || (c.filter && c.filter !== "none") || (c.backdropFilter && c.backdropFilter !== "none") || /(layout|paint|strict|content)/.test(c.contain) || (c.containerType && c.containerType !== "normal") || /(transform|perspective|filter)/.test(c.willChange) || c.contentVisibility === "auto") return p;
    }
    return null;
  }
  function paintedRect(el, raw = bounds(el), text = false) {
    let x = Math.max(raw.x, 0), y = Math.max(raw.y, 0), right = Math.min(raw.right, innerWidth), bottom = Math.min(raw.bottom, innerHeight);
    // A viewport-fixed button escapes ordinary ancestor scrolling; a containing block does not.
    const fixed = fixedContainer(el);
    let p = fixed === undefined ? text ? el : el.parentElement : fixed;
    while (p && p !== root) {
      const c = style(p), r = clientBox(p);
      if (p.clientWidth > 0 && clips(c.overflowX)) { x = Math.max(x, r.x); right = Math.min(right, r.right); }
      if (p.clientHeight > 0 && clips(c.overflowY)) { y = Math.max(y, r.y); bottom = Math.min(bottom, r.bottom); }
      p = p.parentElement;
    }
    return right - x > .5 && bottom - y > .5 ? { x, y, width: right - x, height: bottom - y, right, bottom } : null;
  }
  const intersects = (a, b) => !!a && !!b && Math.min(a.right, b.right) - Math.max(a.x, b.x) > .5 && Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y) > .5;
  const desktop = innerWidth >= 896, main = home.closest("main");
  const innerScroll = !desktop && main && ["auto", "scroll"].includes(style(main).overflowY);
  const host = innerScroll ? main : document.scrollingElement || root;
  const scroll = { selector: innerScroll ? name(main) : "document", scrollTop: host.scrollTop, scrollHeight: host.scrollHeight, clientHeight: host.clientHeight, scrollWidth: host.scrollWidth, clientWidth: host.clientWidth, maxScrollTop: Math.max(0, host.scrollHeight - host.clientHeight) };
  const fab = document.querySelector("#ty-new-fab"), nav = document.querySelector(".ty-bottom-nav,#bwc-mobile-bottom-nav");
  const fabRect = visible(fab) ? paintedRect(fab) : null, navRect = visible(nav) ? paintedRect(nav) : null;
  const mainRect = main && visible(main) ? paintedRect(main) : null;
  if (root.scrollWidth > root.clientWidth) failures.push({ rule: "page-overflow", actual: root.scrollWidth, limit: root.clientWidth, stage });
  if (!desktop) {
    if (!innerScroll || !mainRect) failures.push({ rule: "mobile-scroll-host", stage, actual: scroll.selector, mainRect });
    if (main && main.scrollWidth > main.clientWidth) failures.push({ rule: "main-horizontal-overflow", stage, actual: main.scrollWidth, limit: main.clientWidth });
    if (intersects(mainRect, fabRect)) failures.push({ rule: "main-fab-overlap", stage, main: mainRect, fab: fabRect });
    if (intersects(mainRect, navRect)) failures.push({ rule: "main-nav-overlap", stage, main: mainRect, nav: navRect });
  }
  const targetSelector = "button,a[href],input:not([type=hidden]),select,textarea,[role=button]";
  const targets = [...new Set([home, header, document.querySelector(".ty-bottom-nav,#bwc-mobile-bottom-nav")].filter(Boolean).flatMap(p => [...p.querySelectorAll(targetSelector)]))].filter(visible);
  if (visible(fab)) {
    const overlaps = targets.filter(el => el !== fab && intersects(fabRect, paintedRect(el))).map(el => ({ selector: name(el), text: el.textContent.trim().slice(0, 50), rectangle: paintedRect(el) }));
    if (overlaps.length) failures.push({ rule: "fab-overlap", stage, elements: overlaps });
    const f = bounds(fab);
    if (Math.abs(f.width - 56) > .5 || Math.abs(f.height - 56) > .5) failures.push({ rule: "fab-fixed-size", stage, width: f.width, height: f.height, limit: 56 });
    const hit = document.elementFromPoint(f.x + f.width / 2, f.y + f.height / 2);
    if (!fabRect || !(hit === fab || fab.contains(hit))) failures.push({ rule: "fab-hit-target", stage, fab: f, hit: hit ? name(hit) : null });
    function textOverlaps(selector) {
      const overlaps = [];
      for (const el of document.querySelectorAll(selector)) {
        if (!visible(el)) continue;
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
          if (!walker.currentNode.textContent.trim()) continue;
          const range = document.createRange(); range.selectNodeContents(walker.currentNode);
          const covered = [...range.getClientRects()].map(r => paintedRect(el, r, true)).filter(r => intersects(fabRect, r));
          if (covered.length) overlaps.push({ selector: name(el), date: el.closest(".ty-date-button")?.dataset.date, text: walker.currentNode.textContent.trim(), rectangles: covered });
        }
      }
      return overlaps;
    }
    const agendaText = textOverlaps("#ty-selected-date,#ty-day-count");
    if (agendaText.length) failures.push({ rule: "fab-agenda-text-overlap", stage, fab: fabRect, elements: agendaText });
    if (!desktop) {
      // aria-hidden only affects speech; duplicate weekday labels are filtered by actual CSS visibility.
      const weekText = textOverlaps("#ty-week-days .ty-weekday-full,#ty-week-days .ty-weekday-narrow,#ty-week-days .ty-date-number,#ty-week-days .ty-day-count");
      if (weekText.length) failures.push({ rule: "fab-week-text-overlap", stage, fab: fabRect, elements: weekText });
    }
  }

  if (Math.abs(scroll.scrollTop) > 1) failures.push({ rule: "scroll-position", stage, expected: 0, actual: scroll.scrollTop, host: scroll.selector });
  const elements = [...new Set([home, header].filter(Boolean).flatMap(p => [p, ...p.querySelectorAll("*")]))];
  function horizontalBounds(el) {
    let { x, right } = bounds(el), p = el.parentElement;
    // Do not let the outer main/body clip hide layout overflow; nested board scrolling is intentional.
    while (p && p !== main && p !== document.body && p !== root) {
      if (clips(style(p).overflowX) && p.clientWidth > 0) { const r = clientBox(p); x = Math.max(x, r.x); right = Math.min(right, r.right); }
      p = p.parentElement;
    }
    return { x, right };
  }
  const outside = elements.filter(visible).map(el => {
    const limit = innerScroll && main.contains(el) && fixedContainer(el) !== null ? clientBox(main) : viewport;
    return { selector: name(el), ...horizontalBounds(el), limitLeft: limit.x, limitRight: limit.right };
  }).filter(r => r.right > r.limitRight + .5 || r.x < r.limitLeft - .5);
  if (outside.length) failures.push({ rule: "element-overflow", elements: outside });
  const small = targets.map(el => ({ selector: name(el), label: (el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 60), ...bounds(el) })).filter(r => r.width < 43.99 || r.height < 43.99);
  if (small.length) failures.push({ rule: "touch-target", limit: 44, elements: small });
  const scale = Number(root.getAttribute("data-reading-scale")) || 100;
  const tiny = elements.filter(el => visible(el) && [...el.childNodes].some(n => n.nodeType === Node.TEXT_NODE && n.textContent.trim())).map(el => ({ selector: name(el), font: parseFloat(style(el).fontSize), normalized: parseFloat(style(el).fontSize) * 100 / scale })).filter(r => r.normalized < 12.99);
  if (tiny.length) failures.push({ rule: "minimum-text", normalizedLimit: 13, elements: tiny });
  const week = document.querySelector(".ty-week-card"), agenda = document.querySelector(".ty-agenda"), strip = document.querySelector(".ty-week-scroll");
  const columns = [...document.querySelectorAll(".ty-date-button")].filter(visible).map(el => ({ selector: name(el), date: el.dataset.date, width: bounds(el).width, font: parseFloat(style(el).fontSize) }));
  if (desktop) {
    const narrow = columns.filter(r => r.width + .5 < r.font * 6.25);
    if (narrow.length) failures.push({ rule: "desktop-column", minimumEm: 6.25, elements: narrow });
    if (innerHeight >= 720 && week && bounds(week).bottom > innerHeight + .5) failures.push({ rule: "week-above-fold", actual: bounds(week).bottom, limit: innerHeight });
    if (innerHeight >= 720 && agenda && bounds(agenda).y >= innerHeight) failures.push({ rule: "agenda-above-fold", actual: bounds(agenda).y, limit: innerHeight });
  } else if (strip && strip.scrollWidth > strip.clientWidth) failures.push({ rule: "mobile-week-scroll", actual: strip.scrollWidth, limit: strip.clientWidth });
  if (home.getAttribute("aria-busy") !== "false" || visible(document.querySelector("#ty-retry")) || visible(document.querySelector("#ty-next-retry"))) failures.push({ rule: "load-state", busy: home.getAttribute("aria-busy"), status: document.querySelector("#ty-agenda-status")?.textContent });
  return { failures, measured: { rootWidth: root.clientWidth, scrollWidth: root.scrollWidth, rootFont: parseFloat(style(root).fontSize), scale, palette: root.dataset.theme, mode: root.dataset.mode, columnWidths: columns.map(r => r.width), weekBottom: week && bounds(week).bottom, agendaTop: agenda && bounds(agenda).y, boardScroll: !!strip && strip.scrollWidth > strip.clientWidth, selectedDate: document.querySelector('.ty-date-button[aria-pressed="true"]')?.dataset.date, scrollHost: scroll, mainRect, fabRect, navRect } };
}

export function inspectBottom() {
  const stage = "bottom";

  const root = document.documentElement, home = document.querySelector("#tangyou-home"), header = document.querySelector(".ty-home-header");
  if (!home) return { failures: [{ rule: "page", detail: "首页根节点不存在" }] };
  const failures = [], styles = new Map(), boxes = new Map();
  const style = el => { if (!styles.has(el)) styles.set(el, getComputedStyle(el)); return styles.get(el); };
  const box = r => ({ x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom });
  const bounds = el => { if (!boxes.has(el)) boxes.set(el, box(el.getBoundingClientRect())); return boxes.get(el); };
  const name = el => el.id ? "#" + el.id : el.tagName.toLowerCase() + (typeof el.className === "string" && el.className.trim() ? "." + el.className.trim().split(/\s+/).slice(0, 2).join(".") : "");
  // Layout visibility remains separate from painting: intrinsic targets and fonts are still checked below the fold.
  const visible = el => {
    if (!el || !el.getClientRects().length || el.closest("[hidden],.sr-only,.ty-visually-hidden")) return false;
    const c = style(el), r = bounds(el);
    return c.display !== "none" && c.visibility !== "hidden" && c.clip !== "rect(0px, 0px, 0px, 0px)" && r.width > 1 && r.height > 1;
  };
  const clips = value => ["hidden", "clip", "auto", "scroll"].includes(value);
  const viewport = { x: 0, y: 0, right: innerWidth, bottom: innerHeight };
  const clientBox = el => { const r = bounds(el); return { x: r.x + el.clientLeft, y: r.y + el.clientTop, right: r.x + el.clientLeft + el.clientWidth, bottom: r.y + el.clientTop + el.clientHeight }; };
  function fixedContainer(el) {
    if (style(el).position !== "fixed") return undefined;
    for (let p = el.parentElement; p && p !== root; p = p.parentElement) {
      const c = style(p);
      if (c.transform !== "none" || c.perspective !== "none" || (c.filter && c.filter !== "none") || (c.backdropFilter && c.backdropFilter !== "none") || /(layout|paint|strict|content)/.test(c.contain) || (c.containerType && c.containerType !== "normal") || /(transform|perspective|filter)/.test(c.willChange) || c.contentVisibility === "auto") return p;
    }
    return null;
  }
  function paintedRect(el, raw = bounds(el), text = false) {
    let x = Math.max(raw.x, 0), y = Math.max(raw.y, 0), right = Math.min(raw.right, innerWidth), bottom = Math.min(raw.bottom, innerHeight);
    // A viewport-fixed button escapes ordinary ancestor scrolling; a containing block does not.
    const fixed = fixedContainer(el);
    let p = fixed === undefined ? text ? el : el.parentElement : fixed;
    while (p && p !== root) {
      const c = style(p), r = clientBox(p);
      if (p.clientWidth > 0 && clips(c.overflowX)) { x = Math.max(x, r.x); right = Math.min(right, r.right); }
      if (p.clientHeight > 0 && clips(c.overflowY)) { y = Math.max(y, r.y); bottom = Math.min(bottom, r.bottom); }
      p = p.parentElement;
    }
    return right - x > .5 && bottom - y > .5 ? { x, y, width: right - x, height: bottom - y, right, bottom } : null;
  }
  const intersects = (a, b) => !!a && !!b && Math.min(a.right, b.right) - Math.max(a.x, b.x) > .5 && Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y) > .5;
  const desktop = innerWidth >= 896, main = home.closest("main");
  const innerScroll = !desktop && main && ["auto", "scroll"].includes(style(main).overflowY);
  const host = innerScroll ? main : document.scrollingElement || root;
  const scroll = { selector: innerScroll ? name(main) : "document", scrollTop: host.scrollTop, scrollHeight: host.scrollHeight, clientHeight: host.clientHeight, scrollWidth: host.scrollWidth, clientWidth: host.clientWidth, maxScrollTop: Math.max(0, host.scrollHeight - host.clientHeight) };
  const fab = document.querySelector("#ty-new-fab"), nav = document.querySelector(".ty-bottom-nav,#bwc-mobile-bottom-nav");
  const fabRect = visible(fab) ? paintedRect(fab) : null, navRect = visible(nav) ? paintedRect(nav) : null;
  const mainRect = main && visible(main) ? paintedRect(main) : null;
  if (root.scrollWidth > root.clientWidth) failures.push({ rule: "page-overflow", actual: root.scrollWidth, limit: root.clientWidth, stage });
  if (!desktop) {
    if (!innerScroll || !mainRect) failures.push({ rule: "mobile-scroll-host", stage, actual: scroll.selector, mainRect });
    if (main && main.scrollWidth > main.clientWidth) failures.push({ rule: "main-horizontal-overflow", stage, actual: main.scrollWidth, limit: main.clientWidth });
    if (intersects(mainRect, fabRect)) failures.push({ rule: "main-fab-overlap", stage, main: mainRect, fab: fabRect });
    if (intersects(mainRect, navRect)) failures.push({ rule: "main-nav-overlap", stage, main: mainRect, nav: navRect });
  }
  const targetSelector = "button,a[href],input:not([type=hidden]),select,textarea,[role=button]";
  const targets = [...new Set([home, header, document.querySelector(".ty-bottom-nav,#bwc-mobile-bottom-nav")].filter(Boolean).flatMap(p => [...p.querySelectorAll(targetSelector)]))].filter(visible);
  if (visible(fab)) {
    const overlaps = targets.filter(el => el !== fab && intersects(fabRect, paintedRect(el))).map(el => ({ selector: name(el), text: el.textContent.trim().slice(0, 50), rectangle: paintedRect(el) }));
    if (overlaps.length) failures.push({ rule: "fab-overlap", stage, elements: overlaps });
    const f = bounds(fab);
    if (Math.abs(f.width - 56) > .5 || Math.abs(f.height - 56) > .5) failures.push({ rule: "fab-fixed-size", stage, width: f.width, height: f.height, limit: 56 });
    const hit = document.elementFromPoint(f.x + f.width / 2, f.y + f.height / 2);
    if (!fabRect || !(hit === fab || fab.contains(hit))) failures.push({ rule: "fab-hit-target", stage, fab: f, hit: hit ? name(hit) : null });
    function textOverlaps(selector) {
      const overlaps = [];
      for (const el of document.querySelectorAll(selector)) {
        if (!visible(el)) continue;
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
          if (!walker.currentNode.textContent.trim()) continue;
          const range = document.createRange(); range.selectNodeContents(walker.currentNode);
          const covered = [...range.getClientRects()].map(r => paintedRect(el, r, true)).filter(r => intersects(fabRect, r));
          if (covered.length) overlaps.push({ selector: name(el), date: el.closest(".ty-date-button")?.dataset.date, text: walker.currentNode.textContent.trim(), rectangles: covered });
        }
      }
      return overlaps;
    }
    const agendaText = textOverlaps("#ty-selected-date,#ty-day-count");
    if (agendaText.length) failures.push({ rule: "fab-agenda-text-overlap", stage, fab: fabRect, elements: agendaText });
    if (!desktop) {
      // aria-hidden only affects speech; duplicate weekday labels are filtered by actual CSS visibility.
      const weekText = textOverlaps("#ty-week-days .ty-weekday-full,#ty-week-days .ty-weekday-narrow,#ty-week-days .ty-date-number,#ty-week-days .ty-day-count");
      if (weekText.length) failures.push({ rule: "fab-week-text-overlap", stage, fab: fabRect, elements: weekText });
    }
  }

  if (Math.abs(scroll.scrollTop - scroll.maxScrollTop) > 1) failures.push({ rule: "scroll-position", stage, expected: scroll.maxScrollTop, actual: scroll.scrollTop, host: scroll.selector });
  const last = document.querySelector("#ty-event-list li:last-child");
  if (visible(last) && visible(nav) && bounds(last).bottom > bounds(nav).y + .5) failures.push({ rule: "last-item-obscured", lastBottom: bounds(last).bottom, navTop: bounds(nav).y });
  if (innerScroll && visible(last) && mainRect && bounds(last).bottom > mainRect.bottom + .5) failures.push({ rule: "last-item-clipped", lastBottom: bounds(last).bottom, mainBottom: mainRect.bottom });
  return { failures, measured: { scrollHost: scroll, mainRect, fabRect, navRect, lastItem: visible(last) ? bounds(last) : null } };
}
