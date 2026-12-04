import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { pathToFileURL } from "node:url";
import path from "node:path";
import test from "node:test";
import { build } from "./build.mjs";

const assets = build();
for (const scope of ["demo", "lite"]) {
  const read = file => assets.get(scope + "/" + file).toString();
  test(scope + " uses one installer and no profile downloads", () => {
    const html = read("index.html");
    assert.doesNotMatch(html, /install-area|install-guide|install-sheet|install-bar|shortcuts:|copyInstall|打开安装页|从桌面打开日历/i);
    assert.doesNotMatch(html, /desktop-invite|openInvite|inviteTimer|ios[.]mobileconfig|install[.]html|webClip|discuz/i);
    assert.match(html, /apple-touch-icon/);
    assert.match(html, /apple-mobile-web-app-capable/);
    assert.equal((html.match(/beforeinstallprompt/g) || []).length, 1);
    assert.equal((html.match(/id="calendar-install-script"/g) || []).length, 1);
    assert.ok(html.includes("view='week',cal=null"));
    const seed = JSON.parse(html.match(/<script id="seed" type="application\/json">([^<]+)</)[1]);
    assert.deepEqual(seed.items, []);
    assert.equal(seed.id, scope === "demo" ? "demo-pwa-v1" : "share-v1");
    const sample = html.match(/<script id="demo" type="application\/json">([^<]+)</);
    if (scope === "demo") {
      assert.equal(JSON.parse(sample[1]).series.reduce((n, s) => n + s.dates.length, 0), 3770);
    } else {
      assert.equal(sample, null);
    }
    const app = JSON.parse(read("manifest.webmanifest"));
    for (const k of ["id", "start_url", "scope"]) assert.equal(app[k], "/" + scope + "/");
    assert.deepEqual(app.related_applications, [{platform:"webapp", url:app.scope+"manifest.webmanifest",
      id:"https://tangyou.dongfengqi.top"+app.scope}]);
    for (const icon of app.icons) assert.ok(assets.has(scope + "/" + icon.src));
    const url = "https://tangyou.dongfengqi.top/" + scope + "/";
    assert.ok(html.includes('href="' + url + '"'));
    assert.equal(assets.has(scope + "/ios.mobileconfig"), false);
    assert.equal(assets.has(scope + "/install.html"), false);
  });
}

// Optional browser checks use an isolated local origin, no production accounts or data.
test("file and web installation, all-day validation, concurrent tabs and cache recovery", {
  skip: !process.env.PLAYWRIGHT_MODULE && "Set PLAYWRIGHT_MODULE to the Playwright ESM entry URL",
  timeout: 210000,
}, async t => {
  const { chromium } = await import(process.env.PLAYWRIGHT_MODULE);
  const server = createServer((request, response) => {
    const pathname = new URL(request.url, "http://localhost").pathname.slice(1);
    const file = pathname.replace(/\/$/, "/index.html");
    const body = assets.get(file);
    if (!body) return response.writeHead(404).end();
    const types = { html: "text/html; charset=utf-8", js: "application/javascript",
      png: "image/png", webmanifest: "application/manifest+json" };
    response.writeHead(200, { "Content-Type": types[file.split(".").pop()] || "application/octet-stream" });
    response.end(body);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || undefined });
  t.after(() => browser.close());
  const origin = "http://127.0.0.1:" + server.address().port;
  const safari = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X) AppleWebKit/605.1.15 Version/18.4 Mobile/15E148 Safari/604.1";
  const phone = { isMobile: true, hasTouch: true, viewport: { width: 375, height: 812 } };
  const invite = "#calendar-install[open]";
  const noPopup = async page => {
    await page.waitForTimeout(2250);
    assert.equal(await page.locator("dialog[open],#desktop-invite,#bwc-pwa-banner,.install-sheet").count(), 0);
  };
  const expectInvite = async page => {
    await page.locator(invite).waitFor({timeout: 5000});
    assert.equal(await page.locator("dialog[open]").count(), 1);
    const delay = await page.evaluate(() => window.inviteTime);
    assert.ok(delay >= 1960 && delay < 4000, "delay in milliseconds " + delay);
  };
  const cancel = page => page.locator(invite + " footer button").first().click();
  const profile = page => page.locator("nav [data-do=profile]").click();
  const home = page => page.locator("nav [data-do=home]").click();
  const row = "#bwc-pwa-banner";
  const simulate = async (page, outcome = "accepted") => page.evaluate(outcome => {
    const event = new Event("beforeinstallprompt", {cancelable: true});
    event.prompt = async () => {
      window.promptCount = (window.promptCount || 0) + 1;
      window.userTap = navigator.userActivation.isActive && !document.querySelector("dialog[open]");
      if (outcome === "expired") throw new Error("event expired");
    };
    event.userChoice = Promise.resolve({outcome});
    window.dispatchEvent(event);
  }, outcome);
  // Isolate native event timing from the browser used to run the test.
  const controlled = page => page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      const start = performance.now();
      new MutationObserver(() => {
        if (document.querySelector("#calendar-install[open]")) window.inviteTime ??= performance.now() - start;
      }).observe(document.body, {childList: true, subtree: true, attributes: true, attributeFilter: ["open"]});
    });
    window.addEventListener("beforeinstallprompt", e => {
      if (e.isTrusted) { e.preventDefault(); e.stopImmediatePropagation(); }
    }, true);
  });
  const week = async page => {
    await page.locator("nav [data-do=calendar]").click();
    await page.locator("#grid.week").waitFor();
    assert.equal(await page.locator("[data-view=week]").getAttribute("aria-pressed"), "true");
    for (const view of ["day", "month", "week"]) {
      await page.locator("[data-view=" + view + "]").click();
      await page.locator("#grid." + view).waitFor();
    }
    await page.locator("nav [data-do=home]").click();
  };
  const add = async (page, title) => {
    await page.locator("#fab").tap();
    await page.fill("[name=title]", title);
    await page.fill("[name=start]", "");
    await page.check("[name=all]");
    await page.locator("#editor button:not([type=button])").tap();
    await page.waitForSelector("#editor", { state: "hidden" });
  };
  for (const scope of ["lite", "demo"]) {
    const url = origin + "/" + scope + "/";
    const file = pathToFileURL(path.resolve(import.meta.dirname, "../../release",
      scope === "demo" ? "糖友日历v7-示例版.html" : "糖友日历v7-.html")).href;
    const android = await browser.newPage({ ...phone, viewport: { width: 320, height: 640 },
      userAgent: "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/140.0.0.0 Mobile Safari/537.36" });
    android.setDefaultTimeout(6500);
    const errors = [];
    android.on("pageerror", e => errors.push(e.message));
    await controlled(android);
    const fileCheck = async page => {
      await page.goto(file);
      await expectInvite(page);
      assert.equal(await page.locator(invite + " a").getAttribute("href"),
        "https://tangyou.dongfengqi.top/" + scope + "/#install");
      await cancel(page);
      await page.reload();
      await noPopup(page);
      await profile(page);
      await simulate(page);
      assert.equal(await page.locator(row).count(), 0);
      assert.equal(await page.locator("a.profile-link").getAttribute("href"),
        "https://tangyou.dongfengqi.top/" + scope + "/");
      await home(page);
      assert.equal(await page.locator("main a").count(), 0);
    };
    await fileCheck(android);
    await week(android);
    await android.goto(url);
    await simulate(android);
    await simulate(android);
    await expectInvite(android);
    assert.equal(await android.evaluate(() => window.promptCount || 0), 0);
    await android.locator(invite + " footer button").last().tap();
    assert.ok(await android.evaluate(() => window.userTap && window.promptCount === 1));
    assert.equal(await android.locator(row).count(), 0);
    await android.reload();
    await simulate(android);
    await noPopup(android);
    await profile(android);
    assert.equal(await android.locator(row).count(), 0);
    await home(android);
    await week(android);
    assert.deepEqual(errors, []);
    await android.close();

    const desktop = await browser.newPage({viewport:{width:1280,height:800}});
    desktop.setDefaultTimeout(6500);
    await controlled(desktop);
    await fileCheck(desktop);
    await desktop.goto(url);
    await simulate(desktop);
    await profile(desktop);
    await desktop.locator("[data-dismiss=bwc-pwa-banner]").click();
    await desktop.reload();
    await noPopup(desktop);
    await profile(desktop);
    await simulate(desktop);
    assert.equal(await desktop.locator(row).count(), 0);
    const key = "bwc-banner-dismiss-bwc-pwa-banner:/" + scope + "/";
    await desktop.evaluate(key => localStorage.setItem(key, String(Date.now() - 7 * 86400000 - 1000)), key);
    await desktop.reload();
    await profile(desktop);
    await simulate(desktop);
    assert.equal(await desktop.locator(row).count(), 1);
    await desktop.evaluate(() => window.dispatchEvent(new Event("appinstalled")));
    await desktop.reload();
    await simulate(desktop);
    await profile(desktop);
    assert.equal(await desktop.locator(row).count(), 0);
    const other = scope === "lite" ? "demo" : "lite";
    await desktop.goto(origin + "/" + other + "/");
    await profile(desktop);
    await simulate(desktop);
    assert.equal(await desktop.locator(row).count(), 1);
    await desktop.close();

    const ctx = await browser.newContext({ ...phone, userAgent: safari });
    ctx.setDefaultTimeout(6500);
    const first = await ctx.newPage(), second = await ctx.newPage();
    await controlled(first);
    await fileCheck(first);
    await first.goto(url);
    await expectInvite(first);
    assert.match(await first.locator(invite).innerText(), /分享.*添加到主屏幕/);
    await cancel(first);
    await profile(first);
    assert.equal(await first.locator("#bwc-pwa-banner, a.profile-link, a[href*=mobileconfig]").count(), 0);
    await home(first);
    await first.locator("header [data-do=search]").tap();
    await second.goto(url);
    await add(second, "全天安排");
    await first.locator("#sheet [data-do=close]").tap();
    await first.locator(".agenda .item b", { hasText: "全天安排" }).first().waitFor();
    await first.locator("nav [data-do=calendar]").tap();
    await first.fill("#quick input", "未提交的内容");
    await add(second, "另一项");
    await first.locator("nav [data-do=profile]").tap();
    await first.waitForFunction(() => document.querySelector("#offlineState")?.textContent.includes("已可离线"));
    await first.locator("nav [data-do=calendar]").tap();
    await first.fill("#quick input", "保留草稿");
    await first.evaluate(() => {
      window.updated = new Promise(resolve => window.addEventListener("storage", () => resolve(true), { once: true }));
    });
    await add(second, "第三项");
    await first.evaluate(() => window.updated);
    assert.equal(await first.inputValue("#quick input"), "保留草稿");
    await ctx.setOffline(true);
    await first.evaluate(async () => {
      const key = (await caches.keys()).find(k => k.startsWith("tangyou-"));
      await (await caches.open(key)).delete(location.href);
    });
    await first.locator("nav [data-do=profile]").tap();
    await first.waitForFunction(() => document.querySelector("#offlineState")?.textContent.includes("联网刷新"));
    await ctx.setOffline(false);
    await first.waitForFunction(() => document.querySelector("#offlineState")?.textContent.includes("已可离线"));
    await ctx.setOffline(true);
    await first.reload();
    assert.equal(await first.locator(".agenda .item").count(), 3);
    await ctx.close();

    const existing = await browser.newContext(phone);
    const reopened = await existing.newPage();
    await controlled(reopened);
    await reopened.goto(url);
    await profile(reopened);
    await simulate(reopened);
    assert.equal(await reopened.locator(row).count(), 1);
    const installed = await existing.newPage();
    await installed.addInitScript(() => Object.defineProperty(navigator, "standalone", { value: true }));
    await installed.goto(url);
    await simulate(installed);
    await installed.waitForTimeout(2150);
    await installed.locator("nav [data-do=profile]").tap();
    assert.equal(await installed.locator("dialog[open],.profile-link,#bwc-pwa-banner,[data-do=install]").count(), 0);
    await reopened.locator(row).waitFor({ state: "detached", timeout: 4000 });
    await reopened.reload();
    await simulate(reopened);
    await profile(reopened);
    assert.equal(await reopened.locator(row).count(), 0);
    await existing.close();
  }
  // A late install event, an existing icon and a pending form must all win
  // over the timer, without changing any calendar data.
  const lite = origin + "/lite/";
  const checks = await browser.newContext(phone);
  checks.setDefaultTimeout(6000);
  const edit = await checks.newPage();
  await controlled(edit);
  await edit.goto(lite);
  await edit.locator("#fab").tap();
  await edit.fill("[name=title]", "草稿保留");
  await edit.waitForTimeout(2300);
  assert.equal(await edit.locator(invite).count(), 0);
  assert.equal(await edit.inputValue("[name=title]"), "草稿保留");
  await edit.locator("#sheet [data-do=close]").first().tap();
  await edit.locator(invite).waitFor();
  await simulate(edit, "dismissed");
  await edit.locator(invite + " footer button").last().tap();
  await edit.reload();
  await simulate(edit);
  await noPopup(edit);
  await edit.goto(origin + "/demo/#install");
  await expectInvite(edit);
  assert.equal(await edit.evaluate(() => location.hash), "");
  await simulate(edit, "expired");
  await edit.locator(invite + " footer button").last().tap();
  await edit.locator(invite + " footer button:only-child").waitFor();
  await edit.keyboard.press("Escape");
  await edit.reload();
  await noPopup(edit);
  await checks.close();

  const known = await browser.newPage(phone);
  await controlled(known);
  await known.addInitScript(() => {
    Object.defineProperty(navigator, "getInstalledRelatedApps", {value: async () => [
      {platform: "webapp", url: location.origin + "/lite/manifest.webmanifest"},
    ]});
  });
  await known.goto(lite);
  await simulate(known);
  await profile(known);
  await noPopup(known);
  await known.goto(origin + "/demo/");
  await expectInvite(known);
  await known.evaluate(() => window.dispatchEvent(new Event("appinstalled")));
  await known.locator(invite).waitFor({state:"detached"});
  await known.reload();
  await noPopup(known);
  await known.close();
  // Both icons share one origin. Exported files and offline launches must
  // stay separate, and neither app may evict the other's cached home page.
  const shared = await browser.newContext(phone);
  shared.setDefaultTimeout(6500);
  const page = await shared.newPage();
  const titles = { lite: "正式版的安排", demo: "演示版的安排" };
  for (const [scope, title] of Object.entries(titles)) {
    await page.goto(origin + "/" + scope + "/");
    await page.locator(invite).waitFor();
    await cancel(page);
    await add(page, title);
    await page.locator("nav [data-do=profile]").tap();
    await page.waitForFunction(() => document.querySelector("#offlineState")?.textContent.includes("已可离线"));
    const download = page.waitForEvent("download");
    await page.locator("[data-do=portable]").tap();
    const stream = await (await download).createReadStream();
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    const file = Buffer.concat(chunks).toString();
    assert.doesNotMatch(file, /<link rel="manifest"|ios[.]mobileconfig|desktop-invite/);
    assert.equal((file.match(/id="calendar-install-script"/g) || []).length, 1);
    const personal = JSON.parse(file.match(/<script id="seed" type="application\/json">([^<]+)</)[1]);
    assert.deepEqual(personal.items.map(item => item.title), [title]);
    assert.ok(file.includes('href="https://tangyou.dongfengqi.top/' + scope + '/"'));
  }
  await shared.setOffline(true);
  for (const [scope, title] of Object.entries(titles)) {
    await page.goto(origin + "/" + scope + "/");
    assert.deepEqual(await page.locator(".agenda .item b").allTextContents(), [title]);
  }
  await shared.close();
});
