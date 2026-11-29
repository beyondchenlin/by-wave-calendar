/* Device-local reading size. Shared by the app shell, home popover and settings. */
(function () {
  "use strict";

  var key = "bwc.readingScale";
  var root = document.documentElement;
  var panels = [];
  var toggles = [];
  var currentScale = 100;
  var storageAvailable = true;
  var resizePending = false;
  var activePopover = null;
  var opener = null;
  var initialized = false;

  function normalize(value) {
    var number = Number(value);
    if (!Number.isFinite(number)) return 100;
    return Math.min(140, Math.max(100, Math.round(number)));
  }

  function readPreference() {
    try {
      return normalize(window.localStorage.getItem(key));
    } catch (_error) {
      storageAvailable = false;
      return normalize(root.getAttribute("data-reading-scale"));
    }
  }

  function updatePanel(panel) {
    var range = panel.querySelector("[data-reading-range]");
    var output = panel.querySelector("[data-reading-value]");
    var decrease = panel.querySelector('[data-reading-step="-1"]');
    var increase = panel.querySelector('[data-reading-step="1"]');
    var warning = panel.querySelector("[data-reading-storage-warning]");
    if (range) {
      range.value = String(currentScale);
      range.setAttribute("aria-valuetext", currentScale + "%");
    }
    if (output) output.textContent = currentScale + "%";
    if (decrease) decrease.disabled = currentScale <= 100;
    if (increase) increase.disabled = currentScale >= 140;
    if (warning) warning.hidden = storageAvailable;
    panel.querySelectorAll("[data-reading-preset]").forEach(function (button) {
      var selected = Number(button.getAttribute("data-reading-preset")) === currentScale;
      button.setAttribute("aria-pressed", selected ? "true" : "false");
      var check = button.querySelector("[data-reading-check]");
      if (check) check.hidden = !selected;
    });
  }

  function scheduleResize() {
    if (resizePending) return;
    resizePending = true;
    var schedule = window.requestAnimationFrame || function (callback) { return window.setTimeout(callback, 0); };
    schedule.call(window, function () {
      resizePending = false;
      // Toast UI Calendar listens to resize after the new font metrics
      // reach layout, including cross-tab changes.
      window.dispatchEvent(new Event("resize"));
    });
  }

  function apply(value, persist) {
    var scale = normalize(value);
    var changed = scale !== currentScale;
    currentScale = scale;
    root.style.fontSize = scale + "%";
    root.setAttribute("data-reading-scale", String(scale));
    root.setAttribute("data-reading-large", scale >= 125 ? "true" : "false");
    if (persist) {
      try {
        window.localStorage.setItem(key, String(scale));
        storageAvailable = true;
      } catch (_error) {
        storageAvailable = false;
      }
    }
    panels.forEach(updatePanel);
    if (changed) scheduleResize();
    var result = { scale: currentScale, persisted: storageAvailable };
    window.dispatchEvent(new CustomEvent("bwc:reading-change", { detail: result }));
    return result;
  }

  function higherDialog() {
    var dialogs = window.bwc && window.bwc.dialogs;
    var top = dialogs && typeof dialogs.top === "function" ? dialogs.top() : null;
    return top && top !== activePopover ? top : null;
  }

  function closePopover(restoreFocus) {
    // A shared dialog opened above this popover owns focus until it leaves.
    // Keep its original return target available and never focus behind it.
    if (!activePopover || higherDialog()) return;
    activePopover.hidden = true;
    activePopover = null;
    root.setAttribute("data-reading-open", "false");
    toggles.forEach(function (button) { button.setAttribute("aria-expanded", "false"); });
    var previous = opener;
    opener = null;
    if (restoreFocus !== false && previous && previous.isConnected) {
      previous.focus({ preventScroll: true });
    }
  }

  function togglePopover(button) {
    if (higherDialog()) return;
    var panel = document.getElementById(button.getAttribute("data-reading-toggle"));
    if (!panel || !panel.matches("[data-reading-popover][data-reading-controls]")) return;
    if (activePopover === panel && opener === button) {
      closePopover(true);
      return;
    }
    closePopover(false);
    activePopover = panel;
    opener = button;
    panel.hidden = false;
    root.setAttribute("data-reading-open", "true");
    toggles.forEach(function (toggle) {
      toggle.setAttribute("aria-expanded", toggle.getAttribute("data-reading-toggle") === panel.id ? "true" : "false");
    });
    var selected = panel.querySelector('[data-reading-preset][aria-pressed="true"]') ||
      panel.querySelector("[data-reading-preset]");
    if (selected) selected.focus({ preventScroll: true });
  }

  function initialize() {
    if (initialized) return;
    initialized = true;
    panels = Array.from(document.querySelectorAll("[data-reading-controls]"));
    toggles = Array.from(document.querySelectorAll("[data-reading-toggle]"));
    panels.forEach(function (panel) {
      var range = panel.querySelector("[data-reading-range]");
      if (range) range.addEventListener("input", function () { apply(range.value, true); });
      panel.querySelectorAll("[data-reading-preset]").forEach(function (button) {
        button.addEventListener("click", function () {
          var result = window.BwcReadingPreferences.setScale(button.getAttribute("data-reading-preset"));
          // Keep the warning visible when this browser refuses persistence.
          if (panel === activePopover && result.persisted) closePopover(true);
        });
      });
      panel.querySelectorAll("[data-reading-step]").forEach(function (button) {
        button.addEventListener("click", function () { apply(currentScale + Number(button.getAttribute("data-reading-step")), true); });
      });
      var reset = panel.querySelector("[data-reading-reset]");
      if (reset) reset.addEventListener("click", function () { apply(100, true); });
    });
    toggles.forEach(function (button) {
      button.addEventListener("click", function () { togglePopover(button); });
    });
    document.addEventListener("click", function (event) {
      if (!activePopover || activePopover.contains(event.target)) return;
      if (toggles.some(function (button) { return button.contains(event.target); })) return;
      closePopover(true);
    });
    document.addEventListener("keydown", function (event) {
      if (!activePopover || event.defaultPrevented || event.isComposing || event.key !== "Escape" || higherDialog()) return;
      event.preventDefault();
      event.stopPropagation();
      closePopover(true);
    }, true);
    apply(readPreference(), false);
  }

  // Home and settings use exactly the same normalization, persistence and
  // cross-tab synchronization path. No account data is stored here.
  window.BwcReadingPreferences = {
    setScale: function (value) { return apply(value, true); },
    getScale: function () { return currentScale; },
    isPanelOpen: function () { return activePopover !== null; },
    closePanel: function () { closePopover(true); }
  };

  window.addEventListener("storage", function (event) {
    if (event.key !== key && event.key !== null) return;
    try {
      if (event.storageArea && event.storageArea !== window.localStorage) return;
    } catch (_error) {
      return;
    }
    apply(event.key === null ? 100 : event.newValue, false);
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initialize, { once: true });
  } else {
    initialize();
  }
})();
