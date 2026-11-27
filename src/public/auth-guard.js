// Session guard shared by all server-rendered pages. The server-provided
// account identity binds protected API requests and isolates older open tabs.
// Local storage is only a cross-tab notification; server authentication and
// X-BWC-Account validation remain the authority. No offline queue is deleted.
(function () {
  "use strict";
  var accountMeta = document.querySelector('meta[name="bwc-account"]');
  var accountId = accountMeta ? accountMeta.content : "";
  var accountKey = "bwc.activeAccount";
  var guardedPage = /^\/(app|admin)(\/|$)/.test(window.location.pathname);
  var blocked = false;
  var storageWritable = Boolean(accountMeta);
  var backgrounded = document.visibilityState === "hidden";

  // Public/login pages publish the signed-in identity too (empty after logout),
  // so an older calendar is notified even when the new page has no API calls.
  if (accountMeta) {
    try { window.localStorage.setItem(accountKey, accountId); }
    catch (_e) { storageWritable = false; }
  }

  function isCurrent() {
    if (blocked) return false;
    if (!accountId || !accountMeta || !storageWritable) return true;
    try { return window.localStorage.getItem(accountKey) === accountId; }
    catch (_e) { storageWritable = false; return true; }
  }

  function accountChangedError() {
    var error = new Error("account_changed");
    error.code = "account_mismatch";
    return error;
  }
  function freezePage() {
    if (blocked) return false;
    blocked = true;
    // Stop storage/queue users synchronously before redirecting or handling
    // another browser event. Keep their pending edits available to their owner.
    window.dispatchEvent(new Event("bwc-account-changed"));
    document.documentElement.style.visibility = "hidden";
    return true;
  }
  function toLogin() {
    if (!freezePage()) return;
    try { window.location.replace("/login"); }
    catch (_e) { window.location.href = "/login"; }
  }

  window.bwcAccount = Object.freeze({ id: accountId, isCurrent: isCurrent, block: toLogin });
  if (!guardedPage) return;

  function rawUrl(input) {
    return typeof input === "string" ? input : (input && (input.url || input.href)) || "";
  }

  function shouldGuard(input) {
    try {
      var u = new URL(rawUrl(input), window.location.origin);
      if (u.origin !== window.location.origin || !/^\/api(\/|$)/.test(u.pathname)) return false;
      // A rejected login/MFA action is not session expiry. The identity probe
      // remains protected; its response must agree with the rendered account.
      if (/^\/api\/(v1\/)?auth\//.test(u.pathname) && !/\/auth\/me$/.test(u.pathname)) return false;
      return true;
    } catch (_e) { return false; }
  }

  function accountError(status, payload) {
    var error = payload && payload.error;
    var code = typeof error === "string" ? error : error && error.code;
    return (status === 409 && code === "account_mismatch") ||
      (status === 403 && code === "csrf_invalid");
  }

  if (window.fetch) {
    var originalFetch = window.fetch.bind(window);
    window.fetch = function (input, init) {
      var protectedRequest = shouldGuard(input);
      var options = init;
      if (protectedRequest && accountId) {
        if (!isCurrent()) {
          toLogin();
          return Promise.reject(accountChangedError());
        }
        // Preserve Request headers and the caller's explicit init overrides.
        // An event-store request already bound to its account keeps that value.
        var headers = new Headers(input && input.headers ? input.headers : undefined);
        new Headers(init && init.headers).forEach(function (value, name) { headers.set(name, value); });
        if (!headers.has("X-BWC-Account")) headers.set("X-BWC-Account", accountId);
        options = Object.assign({}, init || {}, { headers: headers });
      }
      return originalFetch(input, options).then(async function (response) {
        if (!protectedRequest || !response) return response;
        // A response started under the old session must not reach cache/UI
        // consumers after another tab has changed the active account.
        if (accountId && !isCurrent()) { toLogin(); throw accountChangedError(); }
        if (response.status === 401) toLogin();
        else if (response.status === 409 || response.status === 403) {
          try { if (accountError(response.status, await response.clone().json())) toLogin(); }
          catch (_e) { /* leave unrelated/malformed errors to their caller */ }
        }
        return response;
      });
    };
  }

  // htmx uses XMLHttpRequest rather than fetch. Bind its API calls too.
  document.addEventListener("htmx:configRequest", function (event) {
    var detail = event.detail;
    if (!detail || !accountId || !shouldGuard(detail.path)) return;
    if (!isCurrent()) { event.preventDefault(); toLogin(); return; }
    detail.headers = detail.headers || {};
    if (!Object.keys(detail.headers).some(function (key) { return key.toLowerCase() === "x-bwc-account"; })) {
      detail.headers["X-BWC-Account"] = accountId;
    }
  });
  document.addEventListener("htmx:responseError", function (event) {
    var detail = event.detail;
    var xhr = detail && detail.xhr;
    if (!xhr) return;
    var path = (detail.pathInfo && detail.pathInfo.requestPath) || "";
    if (path && !shouldGuard(path)) return;
    if (xhr.status === 401) toLogin();
    else {
      try { if (accountError(xhr.status, JSON.parse(xhr.responseText))) toLogin(); } catch (_e) {}
    }
  });

  window.addEventListener("storage", function (event) {
    if (event.key !== accountKey && event.key !== null) return;
    if (!isCurrent()) toLogin();
  });

  var lastPing = 0;
  function recheck(force) {
    if (!isCurrent()) { toLogin(); return; }
    // Without a writable account marker, no cross-tab logout/switch signal
    // can be trusted. Resume by fetching a fresh protected document before
    // allowing local reads; its offline fallback never includes account data.
    if (accountId && !storageWritable && (backgrounded || force)) {
      if (freezePage()) window.location.reload();
      return;
    }
    backgrounded = false;
    var now = Date.now();
    if (blocked || (!force && now - lastPing < 10000)) return;
    lastPing = now;
    try {
      window.fetch("/api/v1/auth/me", { credentials: "same-origin", cache: "no-store" }).catch(function () {});
    } catch (_e) {}
  }
  window.addEventListener("blur", function () { backgrounded = true; });
  window.addEventListener("focus", function () { recheck(false); });
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "visible") recheck(false);
    else backgrounded = true;
  });
  // Restoring a frozen history entry must not republish its stale account.
  window.addEventListener("pageshow", function (event) {
    if (event.persisted) recheck(true);
  });
})();
