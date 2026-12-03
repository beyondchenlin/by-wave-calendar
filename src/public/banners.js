// Handles two flash-like banners injected by partials/banners.ejs:
//   #bwc-verify-banner   — email-verification CTA for unverified accounts
//   #bwc-pwa-banner      — "install to desktop" PWA prompt
// Both have a [data-dismiss=ID] close button (uses localStorage to hide for 7 days)
// and the PWA banner activates only after the browser fires beforeinstallprompt.
(function () {
  "use strict";
  const DISMISS_TTL_MS = 7 * 24 * 60 * 60 * 1000;

  function isDismissed(id) {
    try {
      const v = Number(localStorage.getItem("bwc-banner-dismiss-" + id) || "0");
      return v && Date.now() - v < DISMISS_TTL_MS;
    } catch { return false; }
  }
  function dismiss(id) {
    try { localStorage.setItem("bwc-banner-dismiss-" + id, String(Date.now())); } catch {}
    const el = document.getElementById(id);
    if (el) el.remove();
  }

  // Generic dismiss buttons.
  document.querySelectorAll("[data-dismiss]").forEach((btn) => {
    const id = btn.getAttribute("data-dismiss");
    if (isDismissed(id)) {
      const el = document.getElementById(id);
      if (el) el.remove();
      return;
    }
    btn.addEventListener("click", () => dismiss(id));
  });

  const banner = document.getElementById("bwc-pwa-banner");
  const install = document.getElementById("bwc-pwa-install");
  const entry = document.getElementById("ty-install");
  if (!banner && !entry) return;
  const standalone = window.matchMedia("(display-mode: standalone), (display-mode: window-controls-overlay), (display-mode: minimal-ui)");
  let promptEvent = null;
  function installed() {
    promptEvent = null;
    if (banner) banner.remove();
    if (entry) entry.hidden = true;
  }
  if (standalone.matches || navigator.standalone) { installed(); return; }
  standalone.addEventListener?.("change", () => { if (standalone.matches) installed(); });
  window.addEventListener("appinstalled", installed);
  if (entry) {
    const ua = navigator.userAgent;
    const ios = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const embedded = /MicroMessenger|FBAN|FBAV|Instagram|DingTalk|\bwv\b/i.test(ua);
    const platform = embedded ? "embedded" : ios ? "ios" : /Android/i.test(ua) ? "android" : "desktop";
    entry.querySelectorAll("[data-install-guide]").forEach(el => { el.hidden = el.dataset.installGuide !== platform; });
    entry.querySelector("summary").addEventListener("click", event => {
      if (promptEvent) { event.preventDefault(); requestInstall(); }
    });
  }
  window.addEventListener("beforeinstallprompt", event => {
    if (!entry && !(banner && banner.isConnected)) return;
    // Leave the browser in charge on phones unless the profile entry is available.
    if (!entry && document.documentElement.dataset.tangyou === "true" && window.matchMedia("(max-width:699px)").matches) return;
    event.preventDefault();
    promptEvent = event;
    if (banner?.isConnected && !isDismissed("bwc-pwa-banner")) banner.classList.remove("hidden");
  });
  async function requestInstall() {
    const current = promptEvent;
    if (!current) { if (entry) entry.open = true; return; }
    promptEvent = null;
    banner?.classList.add("hidden");
    try {
      await current.prompt();
      const choice = await current.userChoice;
      if (choice.outcome === "accepted") installed();
    } catch {
      if (entry) entry.open = true;
    }
  }
  install?.addEventListener("click", requestInstall);
})();
