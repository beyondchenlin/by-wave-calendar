// Lite adaptation of upstream src/public/banners.js. Each calendar has its
// own manifest scope, but both use the same origin and localStorage.
(() => {
  "use strict";
  const key = "bwc-banner-dismiss-bwc-pwa-banner:" + new URL("./", location.href).pathname;
  const week = 7 * 24 * 60 * 60 * 1000;
  const standalone = matchMedia("(display-mode: standalone)");
  const launchedFromIcon = () => standalone.matches || navigator.standalone === true;
  let pending = null;
  let dismissedHere = false;
  let busy = false;

  function hidden() {
    if (dismissedHere || launchedFromIcon()) return true;
    try {
      const at = Number(localStorage.getItem(key));
      return at > 0 && Date.now() - at < week;
    } catch { return false; }
  }

  function dismiss() {
    dismissedHere = true;
    pending = null;
    document.getElementById("bwc-pwa-banner")?.remove();
    try { localStorage.setItem(key, String(Date.now())); } catch {}
  }

  // Only the profile page has an install entry. Never cover the calendar.
  function mount() {
    const profile = document.getElementById("offlineState")?.parentElement;
    if (!profile || !pending || busy || hidden() || document.getElementById("bwc-pwa-banner")) return;
    const row = document.createElement("div");
    row.id = "bwc-pwa-banner";
    row.className = "row bottom";
    row.innerHTML = '<button type="button" class="action" id="bwc-pwa-install">安装到桌面</button>'
      + '<button type="button" class="pill" data-dismiss="bwc-pwa-banner">稍后</button>';
    row.lastElementChild.onclick = dismiss;
    row.firstElementChild.onclick = async () => {
      const event = pending;
      pending = null;
      row.remove();
      if (!event || hidden() || busy) return;
      busy = true;
      try {
        await event.prompt();
        if ((await event.userChoice).outcome === "accepted") dismiss();
      } catch {
        // An expired browser event cannot be reused. Wait for a new one.
      } finally {
        busy = false;
      }
    };
    profile.append(row);
  }

  // Chrome can still offer installation for an existing Android shortcut.
  // A standalone launch is a positive signal even for pre-upgrade installs.
  if (launchedFromIcon()) dismiss();
  window.mountInstallBanner = mount;
  window.addEventListener("beforeinstallprompt", event => {
    event.preventDefault();
    if (hidden() || busy) return;
    pending = event;
    mount();
  });
  window.addEventListener("appinstalled", dismiss);
  function refresh() {
    if (hidden()) {
      pending = null;
      document.getElementById("bwc-pwa-banner")?.remove();
    }
  }
  window.addEventListener("storage", event => { if (event.key === key) refresh(); });
  window.addEventListener("pageshow", refresh);
  standalone.addEventListener?.("change", () => { if (launchedFromIcon()) dismiss(); });
})();
