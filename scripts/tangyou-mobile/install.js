// Shared by both portable HTML files and both web apps. Only the web build
// includes a manifest. No request leaves a portable file before the user taps.
(() => {
  "use strict";
  const scope = document.currentScript.dataset.scope;
  const web = !!document.querySelector('link[rel="manifest"]') && /^https?:$/.test(location.protocol);
  const path = "/" + scope + "/";
  const key = "bwc-banner-dismiss-bwc-pwa-banner:" + (web ? "" : "file:") + path;
  const installedKey = key + ":installed";
  const week = 7 * 86400000;
  const mode = matchMedia("(display-mode: standalone)");
  const standalone = () => mode.matches || navigator.standalone === true;
  const fromFile = web && location.hash === "#install";
  const $ = id => document.getElementById(id);
  let event, timer, panel, due = false, done = false, busy = false;

  function read(name) {
    try { return localStorage.getItem(name); } catch {}
    try { return sessionStorage.getItem(name); } catch {}
    try { return history.state?.[name]; } catch { return null; }
  }
  function write(name, value) {
    try { localStorage.setItem(name, value); return; } catch {}
    try { sessionStorage.setItem(name, value); return; } catch {}
    try { history.replaceState({ ...history.state, [name]: value }, ""); } catch {}
  }
  function hidden() {
    const age = Date.now() - Number(read(key) || 0);
    return done || standalone() || read(installedKey) === "1" || (age >= 0 && age < week);
  }
  function stop() {
    done = true;
    due = false;
    clearTimeout(timer);
    event = null;
    $("bwc-pwa-banner")?.remove();
    if (panel?.open) panel.close();
  }
  function later() {
    write(key, String(Date.now()));
    stop();
  }
  function installed() {
    write(installedKey, "1");
    stop();
  }

  // Keep the existing profile actions. They and the timed invitation consume
  // the same one-use browser event and cannot open two prompts.
  function mount() {
    const profile = $("offlineState")?.parentElement;
    if (!profile || !event || busy || hidden() || $("bwc-pwa-banner")) return;
    const row = document.createElement("div");
    row.id = "bwc-pwa-banner";
    row.className = "row bottom";
    row.innerHTML = '<button type="button" class="action" id="bwc-pwa-install">安装到桌面</button>'
      + '<button type="button" class="pill" data-dismiss="bwc-pwa-banner">稍后</button>';
    row.lastElementChild.onclick = later;
    row.firstElementChild.onclick = requestInstall;
    profile.append(row);
  }

  async function requestInstall() {
    if (busy || hidden()) return;
    if (!event) return show(true);
    const prompt = event;
    event = null;
    busy = true;
    due = false;
    clearTimeout(timer);
    $("bwc-pwa-banner")?.remove();
    if (panel?.open) panel.close();
    try {
      // This call must stay synchronous with the click.
      await prompt.prompt();
      await prompt.userChoice;
      if (!done) later(); // Acceptance alone does not prove installation.
    } catch {
      if (!hidden()) show(true);
    } finally {
      busy = false;
    }
  }

  const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const android = /Android/.test(navigator.userAgent);
  const safari = /Macintosh/.test(navigator.userAgent) && /Version\/.*Safari/.test(navigator.userAgent);
  function instructions() {
    if (apple) return "用 Safari 打开，点「分享」→「添加到主屏幕」→「添加」。";
    if (android) return "在 Chrome 右上角点 ⋮，选择「安装应用」或「添加到主屏幕」。";
    if (safari) return "在 Safari 菜单栏选择「文件」→「添加到程序坞」。";
    return "用 Chrome 或 Edge 打开，点地址栏右侧的安装图标，或从浏览器菜单安装。";
  }

  function createPanel() {
    const dialog = document.createElement("dialog");
    dialog.id = "calendar-install";
    dialog.setAttribute("aria-labelledby", "calendar-install-title");
    dialog.setAttribute("aria-describedby", "calendar-install-help");
    dialog.innerHTML = `<style>
      #calendar-install{width:min(420px,calc(100% - 32px));max-height:calc(100vh - 52px - var(--safe));max-height:calc(100dvh - 52px - var(--safe));margin:auto auto calc(32px + var(--safe));padding:24px 16px 16px;border-radius:32px;background:#fff;color:#101010;text-align:center;box-shadow:none}
      #calendar-install::backdrop{background:rgba(0,0,0,.2);backdrop-filter:none}
      #calendar-install h2{font-size:clamp(17px,1.1rem,21px);line-height:24px;font-weight:700}
      #calendar-install p{margin:8px 0 12px;color:#686868;font-size:clamp(13px,.86rem,16px);line-height:1.55;text-wrap:pretty}
      #calendar-install img{width:40px;height:40px;display:block;margin:0 auto 10px;border-radius:9px}
      #calendar-install span{display:block;color:#666;font-size:min(.91rem,17px);line-height:22px;margin-bottom:18px}
      #calendar-install footer{display:flex;gap:8px}
      #calendar-install footer>*{flex:1;display:flex;align-items:center;justify-content:center;border-radius:26px;background:#ebebeb;min-height:44px;font-weight:600;font-size:clamp(16px,1rem,19px);text-decoration:none;padding:6px}
      #calendar-install footer>:last-child{background:#0076de;color:#fff}
      #calendar-install:focus{outline:none}
      @media(min-width:700px){#calendar-install{margin:auto}}
      @media(max-height:480px){#calendar-install{padding-top:14px;margin-bottom:calc(10px + var(--safe))}#calendar-install img{margin-bottom:4px}}
    </style><h2 id="calendar-install-title">添加至桌面</h2>
    <p id="calendar-install-help" aria-live="polite"></p>
    <img alt="" width="40" height="40"><span></span><footer></footer>`;
    dialog.querySelector("img").src = document.querySelector('link[rel="icon"]').href;
    dialog.querySelector("span").textContent = scope === "demo" ? "糖友日历演示" : "糖友日历";
    dialog.addEventListener("cancel", e => { e.preventDefault(); later(); });
    dialog.addEventListener("click", e => {
      if (e.target !== dialog) return;
      const r = dialog.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) later();
    });
    document.body.append(dialog);
    return dialog;
  }

  function show(manual = false) {
    if (hidden()) return;
    due = false;
    panel ||= createPanel();
    const help = $("calendar-install-help");
    const buttons = panel.querySelector("footer");
    if (fromFile) $("calendar-install-title").textContent = event ? "确认安装" : "如何添加到桌面";
    const steps = web && (manual || (!event && (apple || safari || fromFile)));
    const cancel = document.createElement("button");
    cancel.textContent = steps ? "知道了" : "取消";
    cancel.onclick = later;
    buttons.replaceChildren(cancel);
    if (steps) {
      help.textContent = instructions();
    } else {
      help.textContent = !web ? "打开网页版后，按浏览器提示添加到桌面。" :
        event ? "添加后，轻点桌面图标就能打开日历。" : "添加到桌面，下次轻点图标就能打开日历。";
      const add = document.createElement(web ? "button" : "a");
      add.textContent = web && !event ? "如何添加" : fromFile ? "安装" : "添加";
      if (web) add.onclick = requestInstall;
      else {
        add.href = "https://tangyou.dongfengqi.top" + path + "#install";
        add.rel = "noreferrer";
        add.onclick = later;
      }
      buttons.append(add);
    }
    if (!panel.open) {
      panel.showModal();
      panel.focus({preventScroll:true});
    }
  }

  function resume() {
    if (!due || busy || hidden() || document.hidden || document.querySelector("dialog[open]") ||
        document.activeElement?.matches("input, textarea, select, [contenteditable=true]")) return;
    show();
  }
  function refresh() {
    if (standalone()) installed();
    else if (hidden()) stop();
    else resume();
  }
  if (web) {
    window.mountInstallBanner = mount;
    window.addEventListener("beforeinstallprompt", e => {
      e.preventDefault();
      if (busy || hidden()) return;
      event = e;
      if (panel?.open) show();
      mount();
    });
    window.addEventListener("appinstalled", installed);
    mode.addEventListener?.("change", refresh);
  }
  window.addEventListener("storage", e => { if (e.key === key || e.key === installedKey) refresh(); });
  window.addEventListener("pageshow", refresh);
  document.addEventListener("visibilitychange", refresh);
  document.addEventListener("focusout", () => { if (due) setTimeout(resume, 0); });
  document.addEventListener("close", resume, true);

  if (fromFile) {
    try { history.replaceState(history.state, "", location.pathname + location.search); } catch {}
  }
  if (standalone()) return installed();
  if (hidden() || !window.HTMLDialogElement?.prototype.showModal) return;
  if (web && navigator.getInstalledRelatedApps) {
    const manifest = document.querySelector('link[rel="manifest"]').href;
    navigator.getInstalledRelatedApps().then(apps => {
      if (apps.some(app => app.platform === "webapp" &&
          (app.url === manifest || app.id === location.origin + path))) installed();
    }).catch(() => {});
  }
  window.addEventListener("DOMContentLoaded", () => {
    if (!hidden()) timer = setTimeout(() => { due = true; resume(); }, 2000);
  }, {once:true});
})();
