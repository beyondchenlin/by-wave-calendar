(function () {
  "use strict";
  var form = document.querySelector('form[action="/admin/theme"]');
  if (!form) return;
  var root = document.documentElement;
  var initialPalette = root.getAttribute("data-theme") || "indigo";
  var initialDensity = root.getAttribute("data-density") || "comfortable";
  var paletteInputs = Array.from(form.querySelectorAll('input[name="palette"]'));
  var densityInputs = Array.from(form.querySelectorAll('input[name="density"]'));
  var saveButton = form.querySelector('button[type="submit"]');

  function selected(name) {
    var item = form.querySelector('input[name="' + name + '"]:checked');
    return item ? item.value : null;
  }
  function syncCards() {
    form.querySelectorAll(".palette-card").forEach(function (card) {
      var input = card.querySelector('input[name="palette"]');
      if (!input) return;
      var active = input.checked;
      card.classList.toggle("border-brand-600", active);
      card.classList.toggle("bg-brand-50", active);
      card.classList.toggle("border-slate-200", !active);
      card.classList.toggle("bg-white", !active);
      card.setAttribute("aria-checked", active ? "true" : "false");
    });
    form.querySelectorAll("[data-theme-density-card]").forEach(function (card) {
      var input = card.querySelector('input[name="density"]');
      if (!input) return;
      var active = input.checked;
      card.classList.toggle("border-brand-600", active);
      card.classList.toggle("bg-brand-50", active);
      card.classList.toggle("border-slate-200", !active);
      card.classList.toggle("bg-white", !active);
      card.setAttribute("aria-checked", active ? "true" : "false");
    });
  }
  function applyPreview() {
    var palette = selected("palette");
    var density = selected("density");
    if (palette) root.setAttribute("data-theme", palette);
    if (density) root.setAttribute("data-density", density);
    syncCards();
  }
  paletteInputs.concat(densityInputs).forEach(function (input) {
    input.addEventListener("change", applyPreview);
  });
  form.addEventListener("reset", function () {
    window.setTimeout(function () {
      root.setAttribute("data-theme", initialPalette);
      root.setAttribute("data-density", initialDensity);
      syncCards();
    }, 0);
  });
  form.addEventListener("submit", function () {
    if (saveButton) {
      saveButton.disabled = true;
      saveButton.setAttribute("aria-busy", "true");
    }
  });
  applyPreview();
})();