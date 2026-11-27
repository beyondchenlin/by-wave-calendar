(function () {
  "use strict";
  var root = document.documentElement;
  var nav = document.getElementById("bwc-mobile-bottom-nav");
  if (!nav || root.getAttribute("data-tangyou") !== "true") return;
  var lastHeight = -1;
  function measure() {
    var height = Math.ceil(nav.getBoundingClientRect().height);
    if (height === lastHeight) return;
    lastHeight = height;
    root.style.setProperty("--ty-nav-height", height + "px");
  }
  measure();
  if (typeof ResizeObserver === "function") new ResizeObserver(measure).observe(nav);
  window.addEventListener("resize", measure);
  var sourceBadge = document.getElementById("bwc-notif-badge");
  var mobileBadge = nav.querySelector("[data-ty-notif-badge]");
  if (sourceBadge && mobileBadge) {
    function syncBadge() {
      mobileBadge.textContent = sourceBadge.textContent;
      mobileBadge.hidden = sourceBadge.hidden;
    }
    syncBadge();
    new MutationObserver(syncBadge).observe(sourceBadge, {attributes:true,childList:true,characterData:true,subtree:true});
  }
})();
