/* Device-local reading size. This script is shared by the app shell and settings. */
(function () {
  "use strict";

  var key = "bwc.readingScale";
  var root = document.documentElement;
  var panels = [];
  var currentScale = 100;
  var storageAvailable = true;
  var resizePending = false;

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
    });
  }

  function scheduleResize() {
    if (resizePending) return;
    resizePending = true;
    var schedule = window.requestAnimationFrame || function (callback) { return window.setTimeout(callback, 0); };
    schedule.call(window, function () {
      resizePending = false;
      // Toast UI Calendar already listens to resize; notify it after the
      // new font metrics have reached layout, including cross-tab changes.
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
  }

  function initialize() {
    panels = Array.from(document.querySelectorAll("[data-reading-controls]"));
    panels.forEach(function (panel) {
      var range = panel.querySelector("[data-reading-range]");
      if (range) range.addEventListener("input", function () { apply(range.value, true); });
      panel.querySelectorAll("[data-reading-preset]").forEach(function (button) {
        button.addEventListener("click", function () { apply(button.getAttribute("data-reading-preset"), true); });
      });
      panel.querySelectorAll("[data-reading-step]").forEach(function (button) {
        button.addEventListener("click", function () { apply(currentScale + Number(button.getAttribute("data-reading-step")), true); });
      });
      var reset = panel.querySelector("[data-reading-reset]");
      if (reset) reset.addEventListener("click", function () { apply(100, true); });
    });
    apply(readPreference(), false);
  }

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
